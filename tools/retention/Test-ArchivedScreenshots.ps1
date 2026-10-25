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
$refusedPaths = @()
$proof = Join-Path ([IO.Path]::GetFullPath($ProofParent)) ([guid]::NewGuid().ToString('N'))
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
    $null = New-Item -ItemType Junction -Path $link -Target $originals
    Reject { $null = Plain (Join-Path $link 'second.png') } 'junction refused'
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
Write-Host "Synthetic proof retained: $proof"
Write-Host 'No production original, archive, or existing index modified.'
