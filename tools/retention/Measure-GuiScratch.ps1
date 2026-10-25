#requires -Version 7.4
# Read-only, bounded measurement. Directory enumeration supplies cached file sizes;
# do not issue one extra filesystem query per file on the shared mechanical disk.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Root,
    [ValidateRange(1, 200000)][int]$MaxEntries = 200000,
    [ValidateRange(1, 60000)][int]$MaxMs = 10000
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$clock = [Diagnostics.Stopwatch]::StartNew()
$pending = [Collections.Generic.Stack[IO.DirectoryInfo]]::new()
$directory = [IO.DirectoryInfo]::new([IO.Path]::GetFullPath($Root))
for ($parent=$directory; $null -ne $parent; $parent=$parent.Parent) {
    if (!$parent.Exists -or ($parent.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Linked/unavailable scratch root.' }
}
$pending.Push($directory)
$options = [IO.EnumerationOptions]::new()
$options.AttributesToSkip = 0
$options.IgnoreInaccessible = $false
$options.RecurseSubdirectories = $false
[long]$bytes = 0
[int]$entries = 0
while ($pending.Count) {
    foreach ($item in $pending.Pop().EnumerateFileSystemInfos('*', $options)) {
        if (++$entries -gt $MaxEntries -or $clock.ElapsedMilliseconds -ge $MaxMs) { throw 'Shared scratch measurement incomplete; pause affected write' }
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { continue }
        if ($item -is [IO.DirectoryInfo]) { $pending.Push($item) }
        elseif ($item -is [IO.FileInfo]) { $bytes += $item.Length }
        else { throw 'Unknown scratch entry; pause affected write' }
    }
}
if ($clock.ElapsedMilliseconds -ge $MaxMs) { throw 'Shared scratch measurement incomplete; pause affected write' }
[pscustomobject]@{bytes=$bytes;entries=$entries} | ConvertTo-Json -Compress
