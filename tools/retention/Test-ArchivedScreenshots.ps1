#requires -Version 7.4
# Isolated synthetic deletion/restore tests: never use production originals as test targets.
[CmdletBinding()]
param([string]$ProofParent = (Join-Path $PSScriptRoot '../../output/retention-proofs'))
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$tokens = $null; $errors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile(
    (Join-Path $PSScriptRoot 'Clear-AoArchivedScreenshots.ps1'), [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw ($errors | Out-String) }
foreach ($fn in $ast.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst]}, $true)) {
    . ([scriptblock]::Create($fn.Extent.Text))
}
$clock = [Diagnostics.Stopwatch]::StartNew(); $MaxSeconds = 120
$MaxScanFiles = 50000; $MaxReadBytes = 1GB
$script:scanEntries = 0; $script:readBytes = 0L
$refusedPaths = @()
$proof = Join-Path ([IO.Path]::GetFullPath($ProofParent)) ([guid]::NewGuid().ToString('N'))
if ($proof.StartsWith('E:\AO-Scratch-NewFitlab\', [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Link rejection fixtures require an explicit isolated reliable-D ProofParent, not shared E scratch.'
}
$null = New-Item -ItemType Directory -Path $proof
$base = $proof
function Check([bool]$Condition, [string]$Name) {
    if (!$Condition) { throw "FAIL: $Name" }
    Write-Host "PASS: $Name"
}
function Reject([scriptblock]$Action, [string]$Name) {
    $caught = $false
    try { & $Action } catch { $caught = $true; Write-Host "Expected refusal: $($_.Exception.Message)" }
    Check $caught $Name
}
$run = Join-Path $proof 'synthetic-run'
$originals = Join-Path $run 'originals'
$null = New-Item -ItemType Directory -Path $originals
$body = [Text.Encoding]::UTF8.GetBytes('isolated synthetic screenshot bytes; not engine output')
$hash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($body))
$archivePath = Join-Path $run 'synthetic.tar.br'
$archiveFile = [IO.File]::Open($archivePath, 'CreateNew', 'Write', 'None')
try {
    $br = [IO.Compression.BrotliStream]::new($archiveFile, [IO.Compression.CompressionLevel]::Optimal, $true)
    try {
        $tar = [System.Formats.Tar.TarWriter]::new($br, $true)
        try {
            $entry = [System.Formats.Tar.PaxTarEntry]::new([System.Formats.Tar.TarEntryType]::RegularFile, 'canonical.png')
            $entry.DataStream = [IO.MemoryStream]::new($body)
            try { $tar.WriteEntry($entry) } finally { $entry.DataStream.Dispose() }
        } finally { $tar.Dispose() }
    } finally { $br.Dispose() }
} finally { $archiveFile.Dispose() }
$archive = [pscustomobject]@{Path=$archivePath; Manifest=[pscustomobject]@{
    archive=[pscustomobject]@{bytes=(Get-Item -LiteralPath $archivePath).Length; sha256=(HashFile $archivePath)}
    entries=@([pscustomobject]@{path='canonical.png'; bytes=$body.Length; sha256=$hash})}}
$longRelative = ('long-nested-' + ('x' * 90) + '/long-' + ('y' * 90) + '.png')
$inventory = @('alias.png','second.png',$longRelative) | ForEach-Object { [pscustomobject]@{path=$_; bytes=$body.Length; sha256=$hash} }
$info = [pscustomobject]@{Run=$run; Inventory=@($inventory); Archives=@($archive)}
IndexRun $info
$row = [pscustomobject]@{Path=(Join-Path $originals 'alias.png'); Relative='alias.png'; Bytes=$body.Length; SHA256=$hash;
    Archive=$archivePath; ArchiveSHA256=$archive.Manifest.archive.sha256; Member='canonical.png'}
$record = @{}
$journal = Join-Path $run 'cleanup-restore-index.jsonl'
$log = [IO.File]::Open($journal, 'CreateNew', 'ReadWrite', 'Read')
try {
    RestoreFiles $info $originals @($row)
    $null = [IO.File]::SetCreationTimeUtc($row.Path, [datetime]::UtcNow.AddDays(-3))
    $null = [IO.File]::SetLastWriteTimeUtc($row.Path, [datetime]::UtcNow.AddDays(-3))
    VisitArchive $archive {param($e,$m) Check ((HashStream $e.DataStream) -eq $m.sha256) 'archive full member hash'}
    # Simulate a crash after durable journal append, before deletion; resume must not append twice.
    JournalRow $log $row
    $saved = ReadJournal $info
    Check ($saved.Count -eq 1 -and (Test-Path -LiteralPath $row.Path)) 'interruption preserves journal and original'
    $heldArchive = [IO.File]::Open($archivePath, 'Open', 'Read', 'Read')
    try { Check (DeleteDuplicate $info $row $log $saved) 'resume deletes verified duplicate by held handle' }
    finally { $heldArchive.Dispose() }
    Check (!(Test-Path -LiteralPath $row.Path)) 'duplicate absent after deletion'
    Check (!(DeleteDuplicate $info $row $log $saved)) 'repeated delete is idempotent'
    Check ((ReadJournal $info).Count -eq 1) 'resume retains exactly one restore row'
    RestoreFiles $info $originals $saved.Values
    Check ((HashFile $row.Path) -eq $hash) 'delete-journal-restore exact bytes'
    RestoreFiles $info $originals $saved.Values
    Check ((HashFile $row.Path) -eq $hash) 'restore matching original is idempotent'
    [IO.File]::WriteAllText($row.Path, 'conflicting synthetic file')
    Reject { RestoreFiles $info $originals $saved.Values } 'restore rejects conflicting target, no overwrite'
    [IO.File]::SetCreationTimeUtc($row.Path, [datetime]::UtcNow.AddDays(-3))
    [IO.File]::SetLastWriteTimeUtc($row.Path, [datetime]::UtcNow.AddDays(-3))
    Reject { DeleteDuplicate $info $row $log $saved } 'changed original refuses deletion'
    $unique = Join-Path $originals 'uncovered.png'
    [IO.File]::WriteAllText($unique, 'unique evidence')
    $bad = $row.PSObject.Copy(); $bad.Relative='uncovered.png'; $bad.Path=$unique
    Reject { DeleteDuplicate $info $bad $log $saved } 'uncovered original rejected'
    Check (([IO.File]::ReadAllText($unique)) -eq 'unique evidence') 'unique original retained'
    $second = $row.PSObject.Copy(); $second.Relative='second.png'; $second.Path=Join-Path $originals 'second.png'
    RestoreFiles $info $originals @($second)
    [IO.File]::SetCreationTimeUtc($second.Path, [datetime]::UtcNow.AddDays(-3))
    [IO.File]::SetLastWriteTimeUtc($second.Path, [datetime]::UtcNow.AddDays(-3))
    $heldSource = [IO.File]::Open($second.Path, 'Open', 'Read', 'None')
    try { Reject { DeleteDuplicate $info $second $log $saved } 'busy source refused without fallback' }
    finally { $heldSource.Dispose() }
    Check (Test-Path -LiteralPath $second.Path) 'busy original retained'
    Check ((ReadJournal $info).Count -eq 1) 'busy source did not append journal'
    $long = $row.PSObject.Copy(); $long.Relative=$longRelative; $long.Path=Join-Path $originals $longRelative
    RestoreFiles $info $originals @($long)
    [IO.File]::SetCreationTimeUtc($long.Path, [datetime]::UtcNow.AddDays(-3))
    [IO.File]::SetLastWriteTimeUtc($long.Path, [datetime]::UtcNow.AddDays(-3))
    Check ($long.Path.Length -gt 260) 'long-path fixture exceeds Win32 MAX_PATH'
    Check (DeleteDuplicate $info $long $log $saved) 'long-path verified handle deletion succeeds'
    RestoreFiles $info $originals @($long)
    Check ((HashFile $long.Path) -eq $hash) 'long-path original restores exact bytes'
    Reject { $null = Child $originals '../outside.png' -AllowMissing } 'parent traversal refused'
    Reject { $null = Child $originals 'C:/outside.png' -AllowMissing } 'absolute target refused'
    Reject { $null = Child $originals 'a.png:stream' -AllowMissing } 'ADS refused'
    $link = Join-Path $run 'link'
    $linkTarget=$originals
    $createdLink=$false
    try {
        $null = New-Item -ItemType Junction -Path $link -Target $originals
        $createdLink=$true
        Reject { $null = Plain (Join-Path $link 'second.png') } 'junction refused'
    }
    finally {
      if ($createdLink) {
        $metadata=Get-Item -LiteralPath $link -Force
        if (!$link.StartsWith($proof+'\',[StringComparison]::OrdinalIgnoreCase) -or $metadata.LinkType -ne 'Junction' -or $metadata.LinkTarget -ne $linkTarget) {
            throw 'New test junction changed; retain for inspection.'
        }
        # Only this newly-created isolated fixture link, never its target/historical E links.
        Remove-Item -LiteralPath $link -Force -ErrorAction Stop
        Write-Host ('[retention-link]'+([pscustomobject]@{creatorPid=$PID;path=$link;target=$linkTarget;
            linkAbsent=!(Test-Path -LiteralPath $link);targetRetained=(Test-Path -LiteralPath $originals);recursive=$false}|ConvertTo-Json -Compress))
      }
    }
    Check (!(Test-Path -LiteralPath $link) -and (HashFile $second.Path) -eq $hash) 'junction-only teardown retains original target bytes'
} finally { $log.Dispose() }
$before = HashFile $journal
[IO.File]::AppendAllText($journal, '{"partial":')
Reject { ReadJournal $info } 'torn journal refused, never rewritten'
Check ((HashFile $journal) -ne $before) 'torn test index preserved for diagnosis'
$mutex = [Threading.Mutex]::new($false, 'Global\AO-NewFitlab-ArtifactRetention-v1-test')
try {
    Check ($mutex.WaitOne(0)) 'shared mutex acquired'
    $job = Start-ThreadJob { $m=[Threading.Mutex]::new($false,'Global\AO-NewFitlab-ArtifactRetention-v1-test'); try {$m.WaitOne(0)} finally {$m.Dispose()} }
    $busy = $job | Wait-Job | Receive-Job
    Check (!$busy) 'concurrent thread cannot acquire shared lock'
    $mutex.ReleaseMutex()
} finally { $mutex.Dispose() }
$MaxReadBytes=$script:readBytes+$body.Length
$stream=[IO.MemoryStream]::new($body)
try { Check ((HashStream $stream) -eq $hash) 'exact remaining hash-byte budget accepted' } finally { $stream.Dispose() }
$stream=[IO.MemoryStream]::new($body)
try { Reject { HashStream $stream } 'zero remaining read bytes refused before read'; Check ($stream.Position -eq 0) 'read refusal consumes no byte' }
finally { $stream.Dispose() }
$MaxReadBytes=1GB
$MaxScanFiles=$script:scanEntries
Reject { ScanEntry } 'zero remaining scan entries refused'
$MaxScanFiles=50000
$MaxSeconds=2; $clock=[Diagnostics.Stopwatch]::StartNew()
$queryFailure=$null
try { Query 'pwsh' @('-NoProfile','-NonInteractive','-Command','Start-Sleep -Seconds 10') }
catch { $queryFailure=$_.Exception.Message; Write-Host "Expected refusal: $queryFailure" }
Check ($null -ne $queryFailure -and $queryFailure.Contains('Owned guard query timed out') -and $queryFailure.Contains('exitObserved=True')) 'owned external guard query deadline and actual exit, no bypass'
Check ($clock.Elapsed.TotalSeconds -lt 4) 'timed-out owned query exits within bounded cleanup allowance'
$MaxSeconds=120; $clock=[Diagnostics.Stopwatch]::StartNew()
function Guard([string]$Run) { if (!$Run.StartsWith($proof+'\')) { throw 'Test guard outside private proof.' } }
function VerifyBinding([string]$Run) { Guard $Run; return [pscustomobject]@{head=('a'*40)} }
function Archives([string]$Run, $Binding) { Guard $Run; return @($archive) }
$script:fakeFreeValues=@(); $script:fakeFreeIndex=0
function Get-PSDrive([string]$Name) {
    $index=[Math]::Min($script:fakeFreeIndex, $script:fakeFreeValues.Count-1)
    $script:fakeFreeIndex++
    return [pscustomobject]@{Free=$script:fakeFreeValues[$index]}
}
function NewIncrementalFixture([string]$Name) {
    $root=Join-Path $proof $Name
    $null=New-Item -ItemType Directory -Path (Join-Path $root 'originals')
    [IO.File]::WriteAllText((Join-Path $root 'bindings.json'),'isolated binding identity')
    $items=@('one.png','two.png') | ForEach-Object { [pscustomobject]@{path=$_;bytes=$body.Length;sha256=$hash} }
    [IO.File]::WriteAllText((Join-Path $root 'original-inventory.json'),(ConvertTo-Json -InputObject @($items)))
    foreach ($item in $items) {
        $file=Join-Path (Join-Path $root 'originals') $item.path
        [IO.File]::WriteAllBytes($file,$body)
        [IO.File]::SetCreationTimeUtc($file,[datetime]::UtcNow.AddDays(-3))
        [IO.File]::SetLastWriteTimeUtc($file,[datetime]::UtcNow.AddDays(-3))
    }
    return $root
}
$incremental=NewIncrementalFixture 'incremental-files'
$script:fakeFreeValues=@(1GB); $script:fakeFreeIndex=0
$script:removedCount=0; $script:removedBytes=0L; $MaxFiles=1; $MaxBytes=1GB
$first=IncrementalPass $incremental
Check ($first.deletedFiles -eq 1 -and $first.nextArchive -eq 0) 'file budget stops midway without advancing archive cursor'
$script:removedCount=0; $script:removedBytes=0L
$second=IncrementalPass $incremental
Check ($second.deletedFiles -eq 1 -and $second.nextArchive -eq 1) 'next bounded pass resumes same archive then advances cursor'
Check (@(Get-Content -LiteralPath (Join-Path $incremental 'cleanup-restore-index.jsonl')).Count -eq 2) 'incremental resume journal has no duplicate mappings'
$targetRun=NewIncrementalFixture 'incremental-target'
$script:fakeFreeValues=@(1GB,1GB,30GB); $script:fakeFreeIndex=0
$script:removedCount=0; $script:removedBytes=0L; $MaxFiles=100
$target=IncrementalPass $targetRun
Check ($target.deletedFiles -eq 1 -and $target.nextArchive -eq 0) 'mid-delete30GiB target stops, not just entry pressure check'
Check (Test-Path -LiteralPath (Join-Path $targetRun 'originals/two.png')) 'target reached retains remaining duplicate'
$wrapperFile=Join-Path $PSScriptRoot 'Invoke-GuiArtifactRetention.ps1'
$wrapperSource=[IO.File]::ReadAllText($wrapperFile)
$wrapperBase='D:\AI\Workspaces\OrchestratorPilot\newfitlab\state\worktrees\newfitlabgui'
Check ($wrapperSource.Split($wrapperBase).Count -eq 2) 'test harness changes exactly one fixed root, in memory only'
$wrapperSource=$wrapperSource.Replace($wrapperBase,$proof).Replace('Global\AO-NewFitlab-ArtifactRetention-v1','Global\AO-NewFitlab-ArtifactRetention-v1-test')
$testRuns=@(
 'newfitlabgui-47-reliability122/output/pr123-aa09250-run40005648855-attempt1',
 'newfitlabgui-47-equipment124/output/pr125-7194ca2-run40013897914-attempt1',
 'newfitlabgui-47-generators126/output/pr127-6add913-run40022934434-attempt1')
$probeTotal=0L
foreach ($relative in $testRuns) {
    $root=[IO.Path]::GetFullPath((Join-Path $proof $relative))
    $null=New-Item -ItemType Directory -Path $root
    $json=[pscustomobject]@{format='newfitlab-gui-retained-run-v1';runRoot=$root;reclamationComplete=$true}|ConvertTo-Json -Compress
    $file=Join-Path $root 'artifact-retention.v1.json'
    [IO.File]::WriteAllText($file,$json); $probeTotal += (Get-Item -LiteralPath $file).Length
}
$wrapper=[scriptblock]::Create($wrapperSource)
$exact=& $wrapper -AuditOnly -RemainingScanEntries 3 -RemainingReadBytes $probeTotal
Check ($exact.status -eq 'no-candidates' -and $exact.scanEntries -eq 3 -and $exact.readBytes -eq $probeTotal) 'wrapper charges exact three probes and exact read bytes'
$shortScan=& $wrapper -AuditOnly -RemainingScanEntries 2 -RemainingReadBytes $probeTotal
Check ($shortScan.status -eq 'budget-exhausted' -and $shortScan.scanEntries -eq 2 -and $shortScan.readBytes -lt $probeTotal) 'probe scan exhaustion does not enter callee'
$shortRead=& $wrapper -AuditOnly -RemainingScanEntries 3 -RemainingReadBytes ($probeTotal-1)
Check ($shortRead.status -eq 'budget-exhausted' -and $shortRead.readBytes -lt $probeTotal) 'probe read exhaustion does not read last file or enter callee'
$zero=& $wrapper -RemainingSeconds 0
Check ($zero.status -eq 'budget-exhausted' -and $zero.scanEntries -eq 0 -and $zero.readBytes -eq 0) 'zero remaining time performs no probes'
$zero=& $wrapper -RemainingScanEntries 0
Check ($zero.status -eq 'budget-exhausted' -and $zero.scanEntries -eq 0) 'zero remaining scan budget performs no probes'
$zero=& $wrapper -RemainingReadBytes 0
Check ($zero.status -eq 'budget-exhausted' -and $zero.readBytes -eq 0) 'zero remaining read budget performs no probes'
$zero=& $wrapper -RemainingDeleteFiles 0
Check ($zero.status -eq 'budget-exhausted' -and $zero.scanEntries -eq 0 -and $zero.readBytes -eq 0) 'zero remaining delete-file budget performs no probes'
$zero=& $wrapper -RemainingDeleteBytes 0
Check ($zero.status -eq 'budget-exhausted' -and $zero.scanEntries -eq 0 -and $zero.readBytes -eq 0) 'zero remaining delete-byte budget performs no probes'
# A synthetic callee witnesses the positive handoff after two complete records
# and a third missing record. Production callee/roots are never invoked/replaced.
$lastRecord=Join-Path (Join-Path $proof $testRuns[2]) 'artifact-retention.v1.json'
$lastBytes=(Get-Item -LiteralPath $lastRecord).Length
Move-Item -LiteralPath $lastRecord -Destination ($lastRecord+'.retained-test-copy')
$call='& (Join-Path $PSScriptRoot ''Clear-AoArchivedScreenshots.ps1'') @options'
Check ($wrapperSource.Split($call).Count -eq 2) 'test harness intercepts exactly one callee, in memory only'
function Invoke-TestCallee {
    param([int]$RunIndex,[int]$MaxSeconds,[int]$MaxScanFiles,[long]$MaxReadBytes,[int]$MaxFiles,[long]$MaxBytes,
        [switch]$Apply,[switch]$Unattended,[switch]$Incremental)
    $script:calleeOptions=@{}; foreach ($key in $PSBoundParameters.Keys) { $script:calleeOptions[$key]=$PSBoundParameters[$key] }
    return [pscustomobject]@{format='newfitlab-gui-retention-pass-v1';status='synthetic-callee';deletedFiles=0;deletedBytes=0;scanEntries=1;readBytes=7;elapsedMs=0}
}
$handoff=[scriptblock]::Create($wrapperSource.Replace($call,'Invoke-TestCallee @options'))
$script:fakeFreeValues=@(1GB); $script:fakeFreeIndex=0
$received=& $handoff -RemainingSeconds 90 -RemainingScanEntries 4 -RemainingReadBytes ($probeTotal+8) -RemainingDeleteFiles 2 -RemainingDeleteBytes 10
Check ($script:calleeOptions.RunIndex -eq 2 -and $script:calleeOptions.MaxSeconds -gt 0 -and $script:calleeOptions.MaxSeconds -lt 90 -and
    $script:calleeOptions.MaxScanFiles -eq 1 -and $script:calleeOptions.MaxReadBytes -eq ($lastBytes+8) -and
    $script:calleeOptions.MaxFiles -eq 2 -and $script:calleeOptions.MaxBytes -eq 10 -and
    $script:calleeOptions.Apply -and $script:calleeOptions.Unattended -and $script:calleeOptions.Incremental) 'callee receives only remaining time/scan/read, unchanged delete budget'
Check ($received.scanEntries -eq 4 -and $received.readBytes -eq ($probeTotal-$lastBytes+7)) 'returned counters include both probes and callee exactly once'
Write-Host "Synthetic proof retained: $proof"
Write-Host 'No production original, archive, or existing index modified.'
