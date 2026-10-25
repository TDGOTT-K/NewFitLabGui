#requires -Version 7.4
<# GUI hook for the EXISTING cleanup_diagnostics heartbeat only. No scheduler.
Invoke with & in cleanup-pilot.ps1's SAME thread: the shared mutex is reentrant.
A child process while the parent owns the lock must refuse, not bypass it.
All limits are REMAINING pass-wide budgets, not new per-component allowances.
#>
[CmdletBinding()]
param(
    [ValidateRange(0, 300)][int]$RemainingSeconds = 90,
    [ValidateRange(0, 100000)][int]$RemainingScanEntries = 50000,
    [ValidateRange(0, 34359738368)][long]$RemainingReadBytes = 8GB,
    [ValidateRange(0, 20000)][int]$RemainingDeleteFiles = 2000,
    [ValidateRange(0, 4294967296)][long]$RemainingDeleteBytes = 512MB,
    [switch]$AuditOnly
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$started = [Diagnostics.Stopwatch]::StartNew()
$probeEntries=0; $probeBytes=0L
function ProbeBudgetResult {
    return [pscustomobject]@{format='newfitlab-gui-retention-pass-v1';status='budget-exhausted';deletedFiles=0;
        deletedBytes=0;scanEntries=$probeEntries;readBytes=$probeBytes;elapsedMs=$started.ElapsedMilliseconds}
}
if (!$RemainingSeconds -or !$RemainingScanEntries -or !$RemainingReadBytes -or !$RemainingDeleteFiles -or !$RemainingDeleteBytes) {
    return (ProbeBudgetResult)
}
$mutex = [Threading.Mutex]::new($false, 'Global\AO-NewFitlab-ArtifactRetention-v1')
$held = $false
try {
    try { $held = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $held = $true }
    if (!$held) { throw 'Shared retention pass already running; skip GUI hook.' }
    $free = (Get-PSDrive D).Free
    if ($free -ge 15GB -and !$AuditOnly) {
        return [pscustomobject]@{format='newfitlab-gui-retention-pass-v1';status='pressure-not-triggered';deletedFiles=0;deletedBytes=0;scanEntries=0;readBytes=0}
    }
    # Narrow fixed candidates only; never recurse AO roots/Temp. Rotate using the
    # existing maps, so a fully reclaimed run is not decoded again on each heartbeat.
    $base = 'D:\AI\Workspaces\OrchestratorPilot\newfitlab\state\worktrees\newfitlabgui'
    $runs = @(
        'newfitlabgui-47-reliability122/output/pr123-aa09250-run40005648855-attempt1',
        'newfitlabgui-47-equipment124/output/pr125-7194ca2-run40013897914-attempt1',
        'newfitlabgui-47-generators126/output/pr127-6add913-run40022934434-attempt1'
    )
    # A successful pass retains its exact counts in each durable registration;
    # absent/invalid registrations are NOT interpreted as permission to widen scope.
    $selected = -1
    for ($i=0; $i -lt $runs.Count; $i++) {
        if ($probeEntries -ge $RemainingScanEntries -or $started.Elapsed.TotalSeconds -ge $RemainingSeconds) { return (ProbeBudgetResult) }
        $probeEntries++
        $record = Join-Path (Join-Path $base $runs[$i]) 'artifact-retention.v1.json'
        if (!(Test-Path -LiteralPath $record)) { $selected=$i; break }
        $full = [IO.Path]::GetFullPath($record)
        for ($p=$full; $p; $p=[IO.Path]::GetDirectoryName($p)) {
            if ([IO.File]::GetAttributes($p) -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked retention registration.' }
        }
        $length=(Get-Item -LiteralPath $record).Length
        if ($length -gt 1MB) { throw 'Oversized retention registration.' }
        if ($probeBytes + $length -gt $RemainingReadBytes) { return (ProbeBudgetResult) }
        $probeBytes += $length
        $registration = Get-Content -LiteralPath $record -Raw | ConvertFrom-Json
        if ($registration.format -ne 'newfitlab-gui-retained-run-v1' -or $registration.runRoot -ne [IO.Path]::GetFullPath((Join-Path $base $runs[$i])) -or
            !$registration.reclamationComplete) { $selected=$i; break }
    }
    if ($selected -lt 0) {
        return [pscustomobject]@{format='newfitlab-gui-retention-pass-v1';status='no-candidates';deletedFiles=0;deletedBytes=0;
            scanEntries=$probeEntries;readBytes=$probeBytes;targetReached=($free -ge 30GB);elapsedMs=$started.ElapsedMilliseconds}
    }
    $remaining = $RemainingSeconds - [int][Math]::Ceiling($started.Elapsed.TotalSeconds)
    if ($remaining -lt 1 -or $RemainingScanEntries -le $probeEntries -or $RemainingReadBytes -le $probeBytes) { return (ProbeBudgetResult) }
    $options = @{RunIndex=$selected;MaxSeconds=$remaining;MaxScanFiles=($RemainingScanEntries-$probeEntries);
        MaxReadBytes=($RemainingReadBytes-$probeBytes);MaxFiles=$RemainingDeleteFiles;MaxBytes=$RemainingDeleteBytes}
    if (!$AuditOnly) { $options.Apply=$true; $options.Unattended=$true; $options.Incremental=$true }
    $results=[Collections.Generic.List[object]]::new()
    try {
        & (Join-Path $PSScriptRoot 'Clear-AoArchivedScreenshots.ps1') @options | ForEach-Object { $results.Add($_) }
    } catch {
        if (!$results.Count) { throw }
        Write-Warning 'Archive pass stopped fail-closed; returning its actual counters, not retrying.'
    }
    foreach ($result in $results) {
        if ($result.format -ne 'newfitlab-gui-retention-pass-v1') { throw 'Unknown GUI retention result.' }
        $result.scanEntries += $probeEntries; $result.readBytes += $probeBytes
        $result.elapsedMs=$started.ElapsedMilliseconds
        Write-Output $result
    }
} finally {
    if ($held) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
