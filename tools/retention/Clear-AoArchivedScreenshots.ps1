#requires -Version 7.4
<#
Default: independently verify archives and duplicate PNGs, without deleting.
-Apply: verify again, confirm DELETE, journal each restore mapping, then remove duplicates.
-Restore: restore missing journaled PNGs; never overwrite an existing file.
Only the three fixed, completed GUI evidence runs below are in scope.
#>
[CmdletBinding()]
param(
    [switch]$Apply, [switch]$Restore, [switch]$Unattended,
    [ValidateRange(1, 3600)][int]$MaxSeconds = 600,
    [ValidateRange(1, 20000)][int]$MaxFiles = 12000,
    [ValidateRange(1, 4294967296)][long]$MaxBytes = 3GB,
    [ValidateRange(1, 100000)][int]$MaxScanFiles = 50000,
    [ValidateRange(1, 34359738368)][long]$MaxReadBytes = 8GB,
    [ValidateRange(-1, 2)][int]$RunIndex = -1,
    [switch]$Incremental
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($Apply -and $Restore) { throw 'Choose Apply or Restore, not both.' }
if ($Unattended -and !$Apply) { throw 'Unattended requires explicit Apply.' }
if ($Incremental -and (!$Apply -or !$Unattended -or $RunIndex -lt 0)) { throw 'Incremental requires unattended Apply and one fixed RunIndex.' }
$clock = [Diagnostics.Stopwatch]::StartNew()
$script:scanEntries = 0
$script:readBytes = 0L
$removedBytes = 0L; $removedCount = 0
$mutex = [Threading.Mutex]::new($false, 'Global\AO-NewFitlab-ArtifactRetention-v1')
$ownsMutex = $false
try { $ownsMutex = $mutex.WaitOne(0) }
catch [Threading.AbandonedMutexException] { $ownsMutex = $true }
if (!$ownsMutex) { $mutex.Dispose(); throw 'Shared retention lock busy; nothing changed.' }
try {
$base = 'D:\AI\Workspaces\OrchestratorPilot\newfitlab\state\worktrees\newfitlabgui'
$state = 'D:\AI\Workspaces\OrchestratorPilot\newfitlab\state'
$helper = 'D:\AI\Workspaces\NewFitlab\tools\cleanup-state.py'
$runs = @(
    'newfitlabgui-47-reliability122/output/pr123-aa09250-run40005648855-attempt1',
    'newfitlabgui-47-equipment124/output/pr125-7194ca2-run40013897914-attempt1',
    'newfitlabgui-47-generators126/output/pr127-6add913-run40022934434-attempt1'
)
function Plain([string]$Path, [switch]$AllowMissing) {
    $full = [IO.Path]::GetFullPath($Path)
    if (!$full.StartsWith($base + '\', [StringComparison]::OrdinalIgnoreCase)) {
        throw "Outside fixed GUI scope: $full"
    }
    $parts = [Collections.Generic.Stack[string]]::new()
    for ($p = $full; $p; $p = [IO.Path]::GetDirectoryName($p)) { $parts.Push($p) }
    while ($parts.Count) {
        $p = $parts.Pop()
        try { $attributes = [IO.File]::GetAttributes($p) }
        catch [IO.FileNotFoundException] { if ($AllowMissing) { continue }; throw }
        catch [IO.DirectoryNotFoundException] { if ($AllowMissing) { continue }; throw }
        if ($attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Link excluded: $p" }
    }
    return $full
}
function Child([string]$Root, [string]$Relative, [switch]$AllowMissing) {
    if ([IO.Path]::IsPathRooted($Relative) -or $Relative.Contains(':') -or
        $Relative.Replace('\', '/').Split('/') -contains '..') { throw 'Unsafe relative path.' }
    $full = [IO.Path]::GetFullPath((Join-Path $Root $Relative))
    if (!$full.StartsWith($Root.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Path is not strictly below its root.'
    }
    return Plain $full -AllowMissing:$AllowMissing
}
function HashStream($Stream) {
    $hash = [Security.Cryptography.IncrementalHash]::CreateHash([Security.Cryptography.HashAlgorithmName]::SHA256)
    try {
        $buffer = [byte[]]::new(65536)
        while ($true) {
            Budget
            if ($Stream.CanSeek -and $Stream.Position -eq $Stream.Length) { break }
            $limit=[int][Math]::Min($buffer.Length, $MaxReadBytes-$script:readBytes)
            if ($limit -le 0) { throw 'Shared read-byte budget exhausted; files retained.' }
            $count=$Stream.Read($buffer,0,$limit)
            if (!$count) { break }
            $script:readBytes += $count
            $hash.AppendData($buffer, 0, $count)
        }
        return [Convert]::ToHexString($hash.GetHashAndReset())
    } finally { $hash.Dispose() }
}
function ScanEntry {
    Budget
    if ($script:scanEntries -ge $MaxScanFiles) { throw 'Shared scan-entry budget exhausted; files retained.' }
    $script:scanEntries++
}
function ReadText([string]$Path, [long]$Cap=16MB) {
    Budget
    $full=[IO.Path]::GetFullPath($Path)
    if ($full -eq 'D:\AI\disk-audit\ao-safe-cleanup-20261026\excluded-previous-batch.json') {
        for ($p=$full; $p; $p=[IO.Path]::GetDirectoryName($p)) {
            if ([IO.File]::GetAttributes($p) -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked prior refusal list.' }
        }
    } else { $full=Plain $full }
    $length=(Get-Item -LiteralPath $full).Length
    if ($length -gt $Cap -or $script:readBytes + $length -gt $MaxReadBytes) { throw 'Bounded metadata read refused.' }
    $script:readBytes += $length
    return [IO.File]::ReadAllText($full)
}
function Budget {
    if ($clock.Elapsed.TotalSeconds -ge $MaxSeconds) { throw 'Time budget exhausted; retain files and resume next pass.' }
}
function Query([string]$Executable, [string[]]$Arguments, [int[]]$AllowedExitCodes = @(0)) {
    Budget
    $remaining = [int][Math]::Floor(($MaxSeconds - $clock.Elapsed.TotalSeconds) * 1000)
    if ($remaining -lt 1000) { throw 'No time remains for guarded query and owned-process cleanup.' }
    $start = [Diagnostics.ProcessStartInfo]::new($Executable)
    $start.UseShellExecute=$false; $start.CreateNoWindow=$true
    $start.RedirectStandardOutput=$true; $start.RedirectStandardError=$true
    foreach ($argument in $Arguments) { $start.ArgumentList.Add($argument) }
    $process = [Diagnostics.Process]::new(); $process.StartInfo=$start
    try {
        $null = $process.Start()
        $stdout = $process.StandardOutput.ReadToEndAsync(); $stderr=$process.StandardError.ReadToEndAsync()
        if (!$process.WaitForExit([Math]::Min(10000,$remaining - 500))) {
            # Only the exact query process started above, never AO/runner/user sessions.
            $queryPid = $process.Id
            $process.Kill()
            $exited = $process.WaitForExit(500)
            throw "Owned guard query timed out (PID $queryPid, exitObserved=$exited); no permission inferred."
        }
        if ($process.ExitCode -notin $AllowedExitCodes) { throw 'Required guard query failed; nothing authorized.' }
        $remaining = [int][Math]::Floor(($MaxSeconds - $clock.Elapsed.TotalSeconds) * 1000)
        if ($remaining -lt 1 -or !$stdout.Wait($remaining)) { throw 'Guard query output exceeded deadline.' }
        return $stdout.GetAwaiter().GetResult()
    } finally { $process.Dispose() }
}
function CheckOtherCleanup {
    $query = @'
$ErrorActionPreference='Stop'
$found=@(Get-CimInstance Win32_Process -OperationTimeoutSec 5 | Where-Object {
 $_.ProcessId -ne __PARENT__ -and $_.ProcessId -ne $PID -and $_.Name -match '^(pwsh|powershell)(\.exe)?$' -and
 $_.CommandLine -match '(?i)^"?[^"\r\n]*?\b(?:pwsh|powershell)(?:\.exe)?"?\s+(?:-(?:NoLogo|NoProfile|NonInteractive)\s+)*(?:-ExecutionPolicy\s+\w+\s+)?(?:-File\s+)?"?[^"\r\n]*(Clear-AoArchivedScreenshots|Test-ArchivedScreenshots)\.ps1(?:"|\s|$)' -and
 $_.CommandLine -notmatch '(?i)\s-(?:Command|EncodedCommand|c|ec)\s'
})
[Console]::Write(($found.Count -gt 0).ToString())
'@
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($query.Replace('__PARENT__',[string]$PID)))
    if ((Query 'pwsh' @('-NoProfile','-NonInteractive','-EncodedCommand',$encoded)).Trim() -ne 'False') {
        throw 'Another archive cleanup/test is running; nothing changed.'
    }
}
function Exclusions {
    $path = 'D:\AI\disk-audit\ao-safe-cleanup-20261026\excluded-previous-batch.json'
    if ((HashFile $path) -ne '625A135A6516CAEBAB2D090211B943EAA12CC1B95545C305F70697B36A8BBD2E') {
        throw 'Prior refusal list changed/unavailable; no deletion.'
    }
    $paths = @((ReadText $path 1MB) | ConvertFrom-Json)
    if ($paths.Count -ne 121) { throw 'Prior refusal list cardinality differs.' }
    return $paths
}
function NotExcluded([string]$Path) {
    if ($Path -match '(?i)(?:^|[\\/])[^\\/]*nettrace[^\\/]*(?:[\\/]|$)') { throw 'Old nettrace class is protected.' }
    foreach ($excluded in $refusedPaths) {
        $full = [IO.Path]::GetFullPath($excluded).TrimEnd('\')
        if ($Path -eq $full -or $Path.StartsWith($full + '\', 'OrdinalIgnoreCase') -or $full.StartsWith($Path + '\', 'OrdinalIgnoreCase')) {
            throw 'Previously refused path protected.'
        }
    }
}
function HashFile([string]$Path) {
    $s = [IO.File]::Open($Path, 'Open', 'Read', 'Read')
    try { return HashStream $s } finally { $s.Dispose() }
}
function Guard([string]$Run) {
    Budget
    CheckOtherCleanup
    NotExcluded $Run
    $raw = Query 'python' @($helper,'--state',$state,'--endpoint','http://127.0.0.1:43172')
    $snapshot = ($raw -join "`n") | ConvertFrom-Json
    $owner = @($snapshot.Sessions | Where-Object id -eq 'newfitlabgui-47')
    if (!$snapshot.Available -or $owner.Count -ne 1 -or !$owner[0].isTerminated) {
        throw 'Owner unavailable or still active.'
    }
    foreach ($p in $snapshot.ProtectedPaths) {
        $p = [IO.Path]::GetFullPath($p).TrimEnd('\')
        if ($Run -eq $p -or $Run.StartsWith($p + '\', 'OrdinalIgnoreCase') -or
            $p.StartsWith($Run + '\', 'OrdinalIgnoreCase')) { throw 'Live dependency protects run.' }
    }
    foreach ($p in $snapshot.ReferencePrefixes) {
        if ($Run.StartsWith([IO.Path]::GetFullPath($p), 'OrdinalIgnoreCase')) {
            throw 'Live reference prefix protects run.'
        }
    }
    $workspace = [IO.Directory]::GetParent([IO.Directory]::GetParent($Run).FullName).FullName
    $query = @'
$ErrorActionPreference='Stop'
$workspace='__WORKSPACE__'
$found=@(Get-CimInstance Win32_Process -OperationTimeoutSec 5 | Where-Object {
 $_.ProcessId -ne $PID -and $_.ProcessId -ne __PARENT__ -and $_.CommandLine -and
 $_.CommandLine.Replace('/', '\').IndexOf($workspace,[StringComparison]::OrdinalIgnoreCase) -ge 0
})
[Console]::Write(($found.Count -gt 0).ToString())
'@
    $query = $query.Replace('__WORKSPACE__',$workspace.Replace("'","''")).Replace('__PARENT__',[string]$PID)
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($query))
    if ((Query 'pwsh' @('-NoProfile','-NonInteractive','-EncodedCommand',$encoded)).Trim() -ne 'False') { throw 'Workspace process is active.' }
    $null = Plain $Run
}
function VerifyBinding([string]$Run, [switch]$Offline) {
    $bindingPath = Child $Run 'bindings.json'
    $binding = (ReadText $bindingPath) | ConvertFrom-Json
    if ($binding.repository -ne 'TDGOTT-K/NewFitLabGui' -or $binding.incomplete -or
        $binding.conclusion -ne 'success') { throw 'Evidence run is not a completed successful GUI run.' }
    if (!$Offline) {
        $raw = Query 'gh' @('pr','view',[string]$binding.prNumber,'--repo','TDGOTT-K/NewFitLabGui','--json','state,headRefOid')
        $pr = ($raw -join "`n") | ConvertFrom-Json
        if ($pr.state -ne 'MERGED' -or $pr.headRefOid -ne $binding.head) { throw 'PR state/head does not match.' }
        $workspace = [IO.Directory]::GetParent([IO.Directory]::GetParent($Run).FullName).FullName
        $relative = [IO.Path]::GetRelativePath($workspace, $Run).Replace('\', '/')
        $tracked = Query 'git' @('-C',$workspace,'ls-files','--',$relative)
        if ($tracked.Trim().Length) { throw 'Run contains Git tracked files.' }
        $null = Query 'git' @('-C',$workspace,'check-ignore','-q','--',($relative + '/'))
    }
    $pins = @($binding.pins | Where-Object path -in @('original-inventory.json', 'packed-inventory.json'))
    if ($pins.Count -ne 2 -or @($pins.path | Sort-Object -Unique).Count -ne 2) { throw 'Required inventory pins missing/duplicated.' }
    foreach ($pin in $pins) {
        $path = Child $Run $pin.path
        if ((HashFile $path) -ne $pin.sha256) { throw 'Original inventory binding changed.' }
    }
    return $binding
}
function Archives([string]$Run, $Binding) {
    $pack = Child $Run 'pack'
    # Names come only from the bound inventory; no recursive traversal through unknown links.
    $inventory = (ReadText (Child $Run 'packed-inventory.json')) | ConvertFrom-Json
    $found = [Collections.Generic.List[object]]::new()
    foreach ($pin in $inventory | Where-Object { $_.path.EndsWith('.manifest.json') }) {
        $path = Child $pack $pin.path
        if ((HashFile $path) -ne $pin.sha256) { throw 'Archive manifest differs from bound inventory.' }
        $manifest = (ReadText $path) | ConvertFrom-Json
        if ($manifest.head -ne $Binding.head) { throw 'Archive head mismatch.' }
        $archive = Child (Split-Path $path) $manifest.archive.name
        $found.Add([pscustomobject]@{Path=$archive; Manifest=$manifest})
    }
    if (!$found.Count) { throw 'No bound archives found.' }
    return $found
}
function VisitArchive($Archive, [scriptblock]$OnEntry) {
    Budget
    $path = Plain $Archive.Path
    $stream = [IO.File]::Open($path, 'Open', 'Read', 'Read')
    try {
        if ($stream.Length -ne $Archive.Manifest.archive.bytes -or
            (HashStream $stream) -ne $Archive.Manifest.archive.sha256) { throw 'Archive bytes/hash mismatch.' }
        $stream.Position = 0
        if ($script:readBytes + $stream.Length -gt $MaxReadBytes) { throw 'Archive decoding exceeds remaining read budget.' }
        $script:readBytes += $stream.Length
        $brotli = [IO.Compression.BrotliStream]::new($stream, [IO.Compression.CompressionMode]::Decompress, $true)
        try {
            $tar = [System.Formats.Tar.TarReader]::new($brotli, $true)
            try {
                $expected = @{}
                foreach ($e in $Archive.Manifest.entries) {
                    if ($expected.ContainsKey($e.path)) { throw 'Duplicate manifest path.' }
                    $expected[$e.path] = $e
                }
                $seen = @{}
                while ($null -ne ($entry = $tar.GetNextEntry())) {
                    ScanEntry
                    if ($entry.EntryType.ToString() -notin @('RegularFile', 'V7RegularFile')) {
                        throw 'Non-regular tar entry excluded.'
                    }
                    if (!$expected.ContainsKey($entry.Name) -or $seen.ContainsKey($entry.Name)) {
                        throw 'Unknown or duplicate archive member.'
                    }
                    $e = $expected[$entry.Name]
                    if ($entry.Length -ne $e.bytes) { throw 'Archive member length mismatch.' }
                    # The callback must read this stream fully; all entries are visited.
                    & $OnEntry $entry $e
                    $seen[$entry.Name] = $true
                }
                if ($seen.Count -ne $expected.Count) { throw 'Incomplete archive.' }
            } finally { $tar.Dispose() }
        } finally { $brotli.Dispose() }
    } finally { $stream.Dispose() }
}
function ValidateRecord($Info, $Row) {
    $original = @(if ($Info.InventoryMap.ContainsKey($Row.Relative)) { $Info.InventoryMap[$Row.Relative] })
    $archive = @(if ($Info.ArchiveMap.ContainsKey($Row.Archive)) { $Info.ArchiveMap[$Row.Archive] })
    if ($original.Count -ne 1 -or $archive.Count -ne 1 -or !$Row.Relative.EndsWith('.png', 'OrdinalIgnoreCase')) {
        throw 'Recovery mapping outside bound inventory/archive.'
    }
    $member = @(if ($Info.MemberMap[$Row.Archive].ContainsKey($Row.Member)) { $Info.MemberMap[$Row.Archive][$Row.Member] })
    if ($member.Count -ne 1 -or $original[0].sha256 -ne $Row.SHA256 -or $member[0].sha256 -ne $Row.SHA256 -or
        $original[0].bytes -ne $Row.Bytes -or $member[0].bytes -ne $Row.Bytes -or
        $archive[0].Manifest.archive.sha256 -ne $Row.ArchiveSHA256) { throw 'Invalid recovery bytes/hash/member mapping.' }
    # Lexical identity only here; every actual read/delete/restore separately calls Child/Plain.
    $expectedPath = [IO.Path]::GetFullPath((Join-Path (Join-Path $Info.Run 'originals') $Row.Relative))
    if ($Row.PSObject.Properties['Path'] -and $Row.Path -ne $expectedPath) { throw 'Journal absolute path differs.' }
}
function IndexRun($Info) {
    $Info | Add-Member InventoryMap @{}
    $Info | Add-Member ArchiveMap @{}
    $Info | Add-Member MemberMap @{}
    foreach ($item in $Info.Inventory) {
        ScanEntry
        if ($Info.InventoryMap.ContainsKey($item.path)) { throw 'Duplicate original inventory path.' }
        if ([IO.Path]::IsPathRooted($item.path) -or $item.path.Contains(':') -or
            $item.path.Replace('\','/').Split('/') -contains '..') { throw 'Unsafe inventory relative path.' }
        $Info.InventoryMap[$item.path] = $item
    }
    foreach ($archive in $Info.Archives) {
        if ($Info.ArchiveMap.ContainsKey($archive.Path)) { throw 'Duplicate archive path.' }
        $Info.ArchiveMap[$archive.Path] = $archive
        $members = @{}
        foreach ($member in $archive.Manifest.entries) {
            if ($members.ContainsKey($member.path)) { throw 'Duplicate member path.' }
            $members[$member.path] = $member
        }
        $Info.MemberMap[$archive.Path] = $members
    }
}
function ReadJournal($Info) {
    $journal = Child $Info.Run 'cleanup-restore-index.jsonl' -AllowMissing
    $records = @{}
    if (!(Test-Path -LiteralPath $journal)) { return ,$records }
    $length=(Get-Item -LiteralPath $journal).Length
    if ($length -gt 32MB -or $script:readBytes + $length -gt $MaxReadBytes) { throw 'Bounded restore index read refused.' }
    $script:readBytes += $length
    $read = [IO.File]::Open($journal, 'Open', 'Read', 'ReadWrite')
    try {
        $memory = [IO.MemoryStream]::new()
        try { $read.CopyTo($memory); $bytes = $memory.ToArray() } finally { $memory.Dispose() }
    } finally { $read.Dispose() }
    if ($bytes.Length -and $bytes[-1] -ne 10) { throw 'Journal has an incomplete final line; no append or deletion.' }
    foreach ($line in [Text.UTF8Encoding]::new($false, $true).GetString($bytes).Split("`n")) {
        ScanEntry
        if (!$line.Length) { continue }
        $row = $line | ConvertFrom-Json
        ValidateRecord $Info $row
        if ($records.ContainsKey($row.Relative)) { throw 'Duplicate restore index row; preserve for investigation.' }
        $records[$row.Relative] = $row
        if ($records.Count % 500 -eq 0) { Write-Host "Validated $($records.Count) existing recovery mappings." }
    }
    return ,$records
}
function JournalRow($Log, $Row) {
    $bytes = [Text.Encoding]::UTF8.GetBytes(($Row | ConvertTo-Json -Compress) + "`n")
    $Log.Write($bytes, 0, $bytes.Length)
    $Log.Flush($true)
}
function NativeDeleteSupport {
    if ('GuiArchivedPngHandle' -as [type]) { return }
    Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
public static class GuiArchivedPngHandle {
  static string Extended(string p) {
    if(p.StartsWith(@"\\?\")) return p;
    return p.StartsWith(@"\\") ? @"\\?\UNC\"+p.Substring(2) : @"\\?\"+p;
  }
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern SafeFileHandle CreateFileW(string p, uint access, uint share, IntPtr sa, uint creation, uint flags, IntPtr template);
  [DllImport("kernel32.dll", SetLastError=true)]
  static extern bool SetFileInformationByHandle(SafeFileHandle h, int c, ref int info, uint size);
  public static FileStream Open(string path) {
    var h=CreateFileW(Extended(path),0x80010000,0,IntPtr.Zero,3,0x00200000,IntPtr.Zero);
    if(h.IsInvalid) { int error=Marshal.GetLastWin32Error(); h.Dispose(); throw new System.ComponentModel.Win32Exception(error, "Verified source open failed: "+path); }
    return new FileStream(h, FileAccess.Read);
  }
  public static SafeFileHandle HoldDirectory(string path) {
    var h=CreateFileW(Extended(path),0,3,IntPtr.Zero,3,0x02200000,IntPtr.Zero);
    if(h.IsInvalid) { int error=Marshal.GetLastWin32Error(); h.Dispose(); throw new System.ComponentModel.Win32Exception(error); }
    return h;
  }
  public static void MarkDeleted(FileStream source) {
    int yes=1;
    if(!SetFileInformationByHandle(source.SafeFileHandle,4,ref yes,4))
      throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
  }
}
'@
}
function DeleteDuplicate($Info, $Row, $Log, $Records) {
    ValidateRecord $Info $Row
    $path = Child (Child $Info.Run 'originals') $Row.Relative -AllowMissing
    NotExcluded $path
    if (!(Test-Path -LiteralPath $path)) {
        if (!$Records.ContainsKey($Row.Relative)) { throw 'Missing original has no recovery record.' }
        return $false
    }
    NativeDeleteSupport
    $heldDirs = [Collections.Generic.List[IDisposable]]::new()
    try {
        # Prevent parent-directory rename/reparse substitution until held-handle deletion completes.
        for ($p = [IO.Path]::GetDirectoryName($path); $p.StartsWith($base + '\', 'OrdinalIgnoreCase'); $p = [IO.Path]::GetDirectoryName($p)) {
            $heldDirs.Add([GuiArchivedPngHandle]::HoldDirectory((Plain $p)))
        }
        $null = Plain $path
        $file = Get-Item -LiteralPath $path -Force
        if ($file.CreationTimeUtc -gt [datetime]::UtcNow.AddHours(-24) -or $file.LastWriteTimeUtc -gt [datetime]::UtcNow.AddHours(-24)) { return $false }
        # No force, privilege change, fallback delete, or path-based unlink after releasing the verified handle.
        $source = [GuiArchivedPngHandle]::Open($path)
        try {
            if ($source.Length -ne $Row.Bytes -or (HashStream $source) -ne $Row.SHA256) { throw 'Source changed after verification.' }
            if (!$Records.ContainsKey($Row.Relative)) {
                JournalRow $Log $Row
                $Records[$Row.Relative] = $Row
            }
            [GuiArchivedPngHandle]::MarkDeleted($source)
        } finally { $source.Dispose() }
    } finally { foreach ($heldDir in $heldDirs) { $heldDir.Dispose() } }
    if (Test-Path -LiteralPath $path) { throw 'Handle deletion did not complete.' }
    return $true
}
function IncrementalPass([string]$Run) {
    Guard $Run
    $binding = VerifyBinding $Run
    $archives = @(Archives $Run $binding)
    $inventory = @((ReadText (Child $Run 'original-inventory.json')) | ConvertFrom-Json)
    $info = [pscustomobject]@{Run=$Run;Binding=$binding;Archives=$archives;Inventory=$inventory}
    IndexRun $info
    $records = ReadJournal $info
    $bindingHash = HashFile (Child $Run 'bindings.json')
    $cursorFile = Child $Run 'cleanup-progress.v1.jsonl' -AllowMissing
    $next = 0
    if (Test-Path -LiteralPath $cursorFile) {
        if ((Get-Item -LiteralPath $cursorFile).Length -gt 1MB) { throw 'Oversized archive cursor.' }
        $data = ReadText $cursorFile 1MB
        if ($data.Length -and !$data.EndsWith("`n")) { throw 'Torn archive cursor; retain for investigation.' }
        foreach ($line in $data.Split("`n")) {
            if (!$line.Length) { continue }
            ScanEntry
            $row = $line | ConvertFrom-Json
            if ($next -ge $archives.Count -or $row.index -ne $next -or $row.binding -ne $bindingHash -or
                $row.archiveSHA256 -ne $archives[$next].Manifest.archive.sha256) { throw 'Cursor no longer binds archive sequence.' }
            $next++
        }
    }
    # Assign a content alias to exactly one bound archive. Only the current fully
    # decoded/hashed archive can authorize deletion. Uncovered files are never candidates.
    $lookup = @{}
    for ($i=0; $i -lt $archives.Count; $i++) {
        foreach ($member in $archives[$i].Manifest.entries) {
            $key = "$($member.bytes):$($member.sha256)".ToLowerInvariant()
            if (!$lookup.ContainsKey($key)) { $lookup[$key]=[pscustomobject]@{Index=$i;Member=$member.path} }
        }
    }
    $groups = @{}
    foreach ($original in $inventory) {
        ScanEntry
        if (!$original.path.EndsWith('.png','OrdinalIgnoreCase')) { continue }
        $key = "$($original.bytes):$($original.sha256)".ToLowerInvariant()
        if (!$lookup.ContainsKey($key)) { continue }
        $match = $lookup[$key]
        if (!$groups.ContainsKey($match.Index)) { $groups[$match.Index]=[Collections.Generic.List[object]]::new() }
        $archive = $archives[$match.Index]
        $groups[$match.Index].Add([pscustomobject]@{Path=[IO.Path]::GetFullPath((Join-Path (Join-Path $Run 'originals') $original.path));Relative=$original.path;Bytes=$original.bytes;SHA256=$original.sha256;
            Archive=$archive.Path;ArchiveSHA256=$archive.Manifest.archive.sha256;Member=$match.Member})
    }
    NativeDeleteSupport
    $directoryHolds = [Collections.Generic.List[IDisposable]]::new()
    try {
        for ($p=$Run; $p.StartsWith($base + '\','OrdinalIgnoreCase'); $p=[IO.Path]::GetDirectoryName($p)) {
            $directoryHolds.Add([GuiArchivedPngHandle]::HoldDirectory((Plain $p)))
        }
        $journalPath = Child $Run 'cleanup-restore-index.jsonl' -AllowMissing
        $log = [IO.File]::Open($journalPath,'OpenOrCreate','ReadWrite','Read')
        try {
            $log.Position=$log.Length
            $cursor = [IO.File]::Open($cursorFile,'OpenOrCreate','ReadWrite','Read')
            try {
                $cursor.Position=$cursor.Length
                for ($i=$next; $i -lt $archives.Count; $i++) {
                    Budget
                    if ((Get-PSDrive D).Free -ge 30GB -or $removedCount -ge $MaxFiles -or $removedBytes -ge $MaxBytes) { break }
                    Guard $Run
                    $archive=$archives[$i]
                    $held=[IO.File]::Open((Plain $archive.Path),'Open','Read','Read')
                    try {
                        VisitArchive $archive {param($entry,$expected)
                            if ((HashStream $entry.DataStream) -ne $expected.sha256) { throw 'Incremental archive member corrupt.' }
                        }
                        $finished=$true
                        if ($groups.ContainsKey($i)) {
                            foreach ($row in $groups[$i]) {
                                Budget
                                if ((Get-PSDrive D).Free -ge 30GB -or $removedCount -ge $MaxFiles -or $removedBytes + $row.Bytes -gt $MaxBytes) {
                                    $finished=$false; break
                                }
                                if (DeleteDuplicate $info $row $log $records) {
                                    $script:removedCount++; $script:removedBytes += $row.Bytes
                                }
                            }
                        }
                        if (!$finished) { break }
                        JournalRow $cursor ([pscustomobject]@{index=$i;binding=$bindingHash;archiveSHA256=$archive.Manifest.archive.sha256})
                        $next=$i+1
                        Write-Host "Completed archive $next/$($archives.Count); deleted $removedCount PNGs / $removedBytes bytes this pass."
                    } finally { $held.Dispose() }
                }
            } finally { $cursor.Dispose() }
        } finally { $log.Dispose() }
    } finally { foreach ($hold in $directoryHolds) { $hold.Dispose() } }
    return [pscustomobject]@{format='newfitlab-gui-retention-pass-v1';status='incremental';nextArchive=$next;
        totalArchives=$archives.Count;deletedFiles=$removedCount;deletedBytes=$removedBytes;
        scanEntries=$script:scanEntries;readBytes=$script:readBytes;elapsedMs=$clock.ElapsedMilliseconds}
}
function RestoreFiles($RunInfo, [string]$DestinationRoot, $Records) {
    foreach ($group in $Records | Group-Object Archive) {
        $archives = @($RunInfo.Archives | Where-Object Path -eq $group.Name)
        if ($archives.Count -ne 1) { throw 'Journal names an unknown archive.' }
        $archive = $archives[0]
        $members = @{}
        foreach ($row in $group.Group) {
            $original = @($RunInfo.Inventory | Where-Object path -eq $row.Relative)
            $member = @($archive.Manifest.entries | Where-Object path -eq $row.Member)
            if ($original.Count -ne 1 -or $member.Count -ne 1 -or !$row.Relative.EndsWith('.png') -or
                $original[0].sha256 -ne $row.SHA256 -or $member[0].sha256 -ne $row.SHA256 -or
                $original[0].bytes -ne $row.Bytes -or $member[0].bytes -ne $row.Bytes -or
                $archive.Manifest.archive.sha256 -ne $row.ArchiveSHA256) { throw 'Invalid recovery mapping.' }
            $target = Child $DestinationRoot $row.Relative -AllowMissing
            if (Test-Path -LiteralPath $target) {
                if ((HashFile $target) -ne $row.SHA256) { throw 'Existing recovery target differs; no overwrite.' }
                continue
            }
            if (!$members.ContainsKey($row.Member)) { $members[$row.Member] = @() }
            $members[$row.Member] += $row
        }
        if (!$members.Count) { continue }
        VisitArchive $archive {
            param($entry, $expected)
            if (!$members.ContainsKey($entry.Name)) {
                if ((HashStream $entry.DataStream) -ne $expected.sha256) { throw 'Restore archive corrupt.' }
                return
            }
            # A single PNG is bounded; restore aliases from exactly the same decoded bytes.
            if ($entry.Length -gt 64MB) { throw 'Unexpectedly large PNG; restoration stopped.' }
            $memory = [IO.MemoryStream]::new()
            try {
                $entry.DataStream.CopyTo($memory)
                $memory.Position = 0
                if ((HashStream $memory) -ne $expected.sha256) { throw 'Restored PNG hash mismatch.' }
                foreach ($row in $members[$entry.Name]) {
                    $target = Child $DestinationRoot $row.Relative -AllowMissing
                    $null = New-Item -ItemType Directory -Path (Split-Path $target) -Force
                    $null = Plain (Split-Path $target)
                    $out = [IO.File]::Open($target, 'CreateNew', 'Write', 'None')
                    try { $memory.Position = 0; $memory.CopyTo($out); $out.Flush($true) }
                    finally { $out.Dispose() }
                    if ((HashFile $target) -ne $row.SHA256) { throw 'Restored file readback mismatch.' }
                }
            } finally { $memory.Dispose() }
        }
    }
}

CheckOtherCleanup
$refusedPaths = @(Exclusions)
if ($Incremental) { IncrementalPass (Child $base $runs[$RunIndex]); return }
$all = [Collections.Generic.List[object]]::new()
$selectedRuns = if ($RunIndex -lt 0) { $runs } else { @($runs[$RunIndex]) }
foreach ($relativeRun in $selectedRuns) {
    $run = Child $base $relativeRun
    Write-Host "Verifying $relativeRun"
    if (!$Restore) { Guard $run }
    $binding = VerifyBinding $run -Offline:$Restore
    $archives = @(Archives $run $binding)
    $lookup = @{}
    $archiveCount = 0
    foreach ($archive in $archives) {
        VisitArchive $archive {
            param($entry, $expected)
            if ((HashStream $entry.DataStream) -ne $expected.sha256) { throw 'Decoded PNG hash mismatch.' }
            $key = "$($expected.bytes):$($expected.sha256)".ToLowerInvariant()
            if (!$lookup.ContainsKey($key)) {
                $lookup[$key] = [pscustomobject]@{Archive=$archive; Member=$entry.Name}
            }
        }
        $archiveCount++
        if ($archiveCount % 50 -eq 0) { Write-Host "Decoded and verified $archiveCount archives." }
    }
    $originals = Child $run 'originals'
    $inventory = @((ReadText (Child $run 'original-inventory.json')) | ConvertFrom-Json)
    $rows = [Collections.Generic.List[object]]::new()
    $info = [pscustomobject]@{Run=$run; Rows=$rows; Archives=$archives; Binding=$binding; Inventory=$inventory}
    IndexRun $info
    $records = ReadJournal $info
    $info | Add-Member Records $records
    $missingCount = 0
    $uncoveredCount = 0
    $originalCount = 0
    foreach ($item in $inventory) {
        ScanEntry
        $originalCount++
        if ($originalCount % 1000 -eq 0) { Write-Host "Checked $originalCount original inventory entries." }
        $key = "$($item.bytes):$($item.sha256)".ToLowerInvariant()
        $path = Child $originals $item.path -AllowMissing
        if (!$item.path.EndsWith('.png', [StringComparison]::OrdinalIgnoreCase)) {
            if (!(Test-Path -LiteralPath $path -PathType Leaf) -or (Get-Item -LiteralPath $path).Length -ne $item.bytes -or (HashFile $path) -ne $item.sha256) {
                throw 'Protected non-PNG inventory original missing/changed.'
            }
            $uncoveredCount++
            continue
        }
        if (!(Test-Path -LiteralPath $path -PathType Leaf)) {
            if (!$records.ContainsKey($item.path)) { throw "Unjournaled missing original: $($item.path)" }
            $missingCount++
            continue
        }
        if (!$lookup.ContainsKey($key)) {
            if ((Get-Item -LiteralPath $path).Length -ne $item.bytes -or (HashFile $path) -ne $item.sha256) {
                throw 'Uncovered original changed or lost.'
            }
            $uncoveredCount++
            continue
        }
        $file = Get-Item -LiteralPath $path -Force
        if ($file.LastWriteTimeUtc -gt [datetime]::UtcNow.AddHours(-24) -or
            $file.CreationTimeUtc -gt [datetime]::UtcNow.AddHours(-24)) { continue }
        if ($file.Length -ne $item.bytes -or (HashFile $path) -ne $item.sha256) {
            throw "Original changed: $path"
        }
        $match = $lookup[$key]
        $rows.Add([pscustomobject]@{Path=$path; Relative=$item.path; Bytes=$item.bytes; SHA256=$item.sha256;
            Archive=$match.Archive.Path; ArchiveSHA256=$match.Archive.Manifest.archive.sha256;
            Member=$match.Member})
    }
    $bytes = ($rows | Measure-Object Bytes -Sum).Sum
    Write-Host ('Verified duplicates: {0} PNGs, {1:N3} GiB logical; {2} archives retained.' -f
        $rows.Count, ($bytes / 1GB), $archives.Count)
    Write-Host "Existing journal: $($records.Count) rows; $missingCount already absent and recoverable; uncovered retained: $uncoveredCount."
    $all.Add($info)
}
$totalRows = @($all | ForEach-Object { $_.Rows })
$total = ($totalRows | Measure-Object Bytes -Sum).Sum
Write-Host ('Total verified: {0} PNGs, {1:N3} GiB logical.' -f $totalRows.Count, ($total / 1GB))
if ($Restore) {
    foreach ($info in $all) {
        $journal = Child $info.Run 'cleanup-restore-index.jsonl' -AllowMissing
        if (!(Test-Path -LiteralPath $journal)) { continue }
        $records = @((ReadText $journal 32MB).Split("`n") | Where-Object Length | ForEach-Object { $_ | ConvertFrom-Json } |
            Sort-Object Relative -Unique)
        RestoreFiles $info (Child $info.Run 'originals') $records
        Write-Host "Restoration verified: $($info.Run)"
    }
    return
}
if (!$Apply) {
    Write-Host 'Audit complete. Nothing deleted; all archives and originals retained.'
    Write-Output ([pscustomobject]@{format='newfitlab-gui-retention-pass-v1';status='audited';deletedFiles=0;deletedBytes=0;
        scanEntries=$script:scanEntries;readBytes=$script:readBytes;elapsedMs=$clock.ElapsedMilliseconds})
    return
}
Write-Host 'This removes verified duplicate PNG files permanently; retained archives can restore their exact bytes.'
if (!$Unattended -and (Read-Host 'Type DELETE to continue; anything else cancels') -cne 'DELETE') {
    Write-Host 'Cancelled. Nothing deleted.'; return
}
$before = (Get-PSDrive D).Free
[long]$removedBytes = 0
$removedCount = 0
$plannedCount = $totalRows.Count
Write-Host "Starting deletion: $plannedCount verified PNGs. Recovery mapping is flushed before each removal."
foreach ($info in $all) {
    if ($removedCount -ge $MaxFiles -or $removedBytes -ge $MaxBytes -or (Get-PSDrive D).Free -ge 30GB) { break }
    Write-Host "Deleting duplicates in: $($info.Run)"
    Guard $info.Run
    $null = VerifyBinding $info.Run
    $journal = Child $info.Run 'cleanup-restore-index.jsonl' -AllowMissing
    # Keep the append-only map locked against concurrent writers/deletion for this run.
    $log = [IO.File]::Open($journal, 'OpenOrCreate', 'ReadWrite', 'Read')
    try {
    $log.Position = $log.Length
    $archiveGroups = @($info.Rows | Group-Object Archive)
    $groupNumber = 0
    foreach ($group in $archiveGroups) {
        if ($removedCount -ge $MaxFiles -or $removedBytes -ge $MaxBytes -or (Get-PSDrive D).Free -ge 30GB) { break }
        $groupNumber++
        if ($groupNumber -eq 1 -or $groupNumber % 25 -eq 0) {
            Write-Host "Checking AO dependencies for archive group $groupNumber/$($archiveGroups.Count)..."
        }
        Guard $info.Run
        $archivePath = Plain $group.Name
        # Keep retained archive locked against writers/deletion while removing its verified duplicate PNGs.
        $held = [IO.File]::Open($archivePath, 'Open', 'Read', 'Read')
        try {
            if ((HashStream $held) -ne $group.Group[0].ArchiveSHA256) { throw 'Retained archive changed.' }
            foreach ($row in $group.Group) {
                Budget
                if ((Get-PSDrive D).Free -ge 30GB) { Write-Host 'D target30GiB reached; retaining remaining duplicates.'; break }
                if ($removedCount -ge $MaxFiles -or $removedBytes + $row.Bytes -gt $MaxBytes) { break }
                if (!(DeleteDuplicate $info $row $log $info.Records)) { continue }
                $removedBytes += $row.Bytes
                $removedCount++
                if ($removedCount % 250 -eq 0 -or $removedCount -eq $plannedCount) {
                    Write-Host ('Deleted {0}/{1} PNGs, {2:N3} GiB logical; recovery indexes saved.' -f
                        $removedCount, $plannedCount, ($removedBytes / 1GB))
                }
            }
        } finally { $held.Dispose() }
    }
    } finally { $log.Dispose() }
}
Write-Host ('Removed {0} duplicate PNGs / {1:N3} GiB logical. D: free {2:N2} -> {3:N2} GiB.' -f
    $removedCount, ($removedBytes / 1GB), ($before / 1GB), ((Get-PSDrive D).Free / 1GB))
Write-Host 'Archives and recovery indexes remain in each evidence run. Use -Restore to recover missing PNGs.'
Write-Host 'Old original-inventory files remain intact as historical records; loose PNGs now require restoration.'
Write-Output ([pscustomobject]@{format='newfitlab-gui-retention-pass-v1';status='completed';deletedFiles=$removedCount;
    deletedBytes=$removedBytes;scanEntries=$script:scanEntries;readBytes=$script:readBytes;
    elapsedMs=$clock.ElapsedMilliseconds;freeBefore=$before;freeAfter=(Get-PSDrive D).Free})
} catch {
    Write-Output ([pscustomobject]@{format='newfitlab-gui-retention-pass-v1';status='stopped';deletedFiles=$removedCount;
        deletedBytes=$removedBytes;scanEntries=$script:scanEntries;readBytes=$script:readBytes;
        elapsedMs=$clock.ElapsedMilliseconds;error=$_.Exception.Message})
    throw
} finally {
    if ($ownsMutex) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}


