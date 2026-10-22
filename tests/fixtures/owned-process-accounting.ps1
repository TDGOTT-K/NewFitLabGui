# Offline regression only. No CIM, process lookup, enumeration, launch, or kill.
# This is not an alternative cleanup mechanism: cleanup holds the actual main.
$ErrorActionPreference = 'Stop'

function ConvertTo-Instant([object]$Value) {
    # Never infer the host timezone for an offsetless timestamp.
    if ($Value -isnot [string] -or $Value -notmatch '(Z|[+-]\d{2}:\d{2})$') { throw 'Explicit offset required' }
    $parsed = [DateTimeOffset]::MinValue
    if (-not [DateTimeOffset]::TryParse($Value, [Globalization.CultureInfo]::InvariantCulture,
        [Globalization.DateTimeStyles]::None, [ref]$parsed)) { throw 'Invalid timestamp' }
    return $parsed
}

function New-Envelope([object[]]$FixtureRows) {
    return @{ rows = @($FixtureRows); outputComplete = $true; shellExit = 0 }
}

function Get-OfflineAccounting([string]$StartText, [string]$EndText, [scriptblock]$Collect) {
    $result = [ordered]@{ status = 'unknown'; reason = 'invalid-time-bound'; matchingPids = $null;
        matchingCount = $null; queryComplete = $false; absenceProven = $false }
    try {
        $from = ConvertTo-Instant $StartText
        $to = ConvertTo-Instant $EndText
        if ($from -gt $to) { return $result }
    } catch { return $result }
    # A shell0 cannot replace explicit collection success. Default nonterminating
    # errors become exceptions; even a collector overriding ErrorAction Continue
    # is detected via ErrorRecord, never silently filtered into zero rows.
    try { $output = @(& $Collect 2>&1) }
    catch { $result.status = 'error'; $result.reason = 'query-error'; return $result }
    if (@($output | Where-Object { $_ -is [Management.Automation.ErrorRecord] }).Count) {
        $result.status = 'error'; $result.reason = 'query-error'; return $result
    }
    $result.reason = 'incomplete-query'
    if ($output.Count -ne 1 -or $output[0] -isnot [Collections.IDictionary]) { return $result }
    $envelope = $output[0]
    if ($envelope.Contains('shellExit') -and $envelope.shellExit -is [int] -and $envelope.shellExit -ne 0) {
        $result.status = 'error'; $result.reason = 'query-error'; return $result
    }
    if ($envelope.outputComplete -isnot [bool] -or -not $envelope.outputComplete -or
        $envelope.shellExit -isnot [int] -or -not $envelope.Contains('rows') -or $envelope.rows -isnot [array]) { return $result }
    $matchingIds = @()
    try {
        foreach ($row in $envelope.rows) {
            if ($row -isnot [Collections.IDictionary] -or $row.pid -isnot [int] -or
                $row.executable -isnot [string] -or $row.argv -isnot [string]) { throw 'Invalid row' }
            $instant = ConvertTo-Instant $row.created
            # Explicit inclusive endpoints; one 100ns tick outside is excluded.
            if ($instant -ge $from -and $instant -le $to -and
                [StringComparer]::OrdinalIgnoreCase.Equals($row.executable, $executable) -and $row.argv -notmatch '--type=') {
                $matchingIds += $row.pid
            }
        }
    } catch { $result.reason = 'invalid-row'; return $result }
    $result.status = 'success'; $result.reason = 'complete-query'
    $result.queryComplete = $true; $result.matchingCount = $matchingIds.Count; $result.matchingPids = @($matchingIds)
    # Even a complete empty synthetic result proves no live main/tree absence.
    return $result
}

$executable = 'D:\synthetic\issue91\node_modules\electron\dist\electron.exe'
$rows = @(
    @{ pid = 60288; created = '2026-10-21T07:16:44.51459+08:00'; executable = $executable; argv = 'tests/fixtures/owned-electron.cjs' },
    @{ pid = 42984; created = '2026-10-21T07:16:45.48521+08:00'; executable = $executable; argv = 'tests/fixtures/owned-electron.cjs' }
)
$start = [DateTimeOffset]'2026-10-20T23:16:30Z'
$end = [DateTimeOffset]'2026-10-20T23:17:10Z'
# The incident host parsed [datetime]'...Z' to Local(+08) 07:16, then
# compared those wall ticks with CreationDate.ToUniversalTime() 23:16.
# Freeze that offset here so the regression also reproduces on UTC CI hosts.
$oldStart = $start.ToOffset([TimeSpan]::FromHours(8)).DateTime
$oldEnd = $end.ToOffset([TimeSpan]::FromHours(8)).DateTime
$old = @($rows | Where-Object {
    $utc = ([DateTimeOffset]$_.created).UtcDateTime
    $utc -ge $oldStart -and $utc -le $oldEnd
})
$correct = Get-OfflineAccounting '2026-10-20T23:16:30Z' '2026-10-21T07:17:10+08:00' { New-Envelope $rows }
if ($old.Count -ne 0 -or $correct.matchingCount -ne 2) { throw 'Cross-date UTC/+08 regression' }
$boundaryRows = @(
    @{ pid = 1; created = '2026-10-20T23:16:30Z'; executable = $executable; argv = 'tests/fixtures/owned-electron.cjs' },
    @{ pid = 2; created = '2026-10-21T07:17:10+08:00'; executable = $executable; argv = 'tests/fixtures/owned-electron.cjs' },
    @{ pid = 3; created = '2026-10-21T07:16:29.9999999+08:00'; executable = $executable; argv = 'tests/fixtures/owned-electron.cjs' },
    @{ pid = 4; created = '2026-10-20T23:17:10.0000001Z'; executable = $executable; argv = 'tests/fixtures/owned-electron.cjs' }
)
$filteredRows = @($rows) + @(
    @{ pid = 5; created = $rows[0].created; executable = 'D:\synthetic\other\electron.exe'; argv = 'tests/fixtures/owned-electron.cjs' },
    @{ pid = 6; created = $rows[0].created; executable = $executable; argv = '--type=renderer' }
)
$invalidRows = @($rows) + @(@{ pid = 7; created = 'not-a-time+08:00'; executable = $executable; argv = 'fixture' })
$offsetlessRows = @(@{ pid = 8; created = '2026-10-21T07:16:45'; executable = $executable; argv = 'fixture' })
$fromText = '2026-10-20T23:16:30Z'; $toText = '2026-10-21T07:17:10+08:00'
@{
    replay = @{ oldMatches = @($old | ForEach-Object { $_.pid }); correctedMatches = $correct.matchingPids; absenceProven = $false;
        utc = @($rows | ForEach-Object { ([DateTimeOffset]$_.created).UtcDateTime.ToString('o') }) }
    boundaries = Get-OfflineAccounting $fromText $toText { New-Envelope $boundaryRows }
    filters = Get-OfflineAccounting $fromText $toText { New-Envelope $filteredRows }
    invalidStart = Get-OfflineAccounting 'not-a-timeZ' $toText { throw 'Collector must not run' }
    invalidEnd = Get-OfflineAccounting $fromText 'not-a-timeZ' { throw 'Collector must not run' }
    invertedBounds = Get-OfflineAccounting $toText $fromText { throw 'Collector must not run' }
    offsetlessBound = Get-OfflineAccounting '2026-10-20T23:16:30' $toText { throw 'Collector must not run' }
    invalidCreation = Get-OfflineAccounting $fromText $toText { New-Envelope $invalidRows }
    offsetlessCreation = Get-OfflineAccounting $fromText $toText { New-Envelope $offsetlessRows }
    queryThrows = Get-OfflineAccounting $fromText $toText { Write-Error 'Synthetic CIM Invalid query'; New-Envelope @() }
    nonTerminatingError = Get-OfflineAccounting $fromText $toText { Write-Error 'Synthetic CIM Invalid query' -ErrorAction Continue; New-Envelope @() }
    queryExitFailure = Get-OfflineAccounting $fromText $toText { @{ rows = @(); outputComplete = $true; shellExit = 1 } }
    missingOutput = Get-OfflineAccounting $fromText $toText { }
    incompleteOutput = Get-OfflineAccounting $fromText $toText { @{ rows = @(); outputComplete = $false; shellExit = 0 } }
    completeEmpty = Get-OfflineAccounting $fromText $toText { New-Envelope @() }
} | ConvertTo-Json -Compress -Depth 8
