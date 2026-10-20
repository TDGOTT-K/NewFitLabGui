# Offline regression only. No CIM, process lookup, enumeration, launch, or kill.
$ErrorActionPreference = 'Stop'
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
$correct = @($rows | Where-Object {
    $instant = [DateTimeOffset]$_.created
    $instant -ge $start -and $instant -le $end -and $_.executable -eq $executable -and $_.argv -notmatch '--type='
})
if ($old.Count -ne 0 -or $correct.Count -ne 2) { throw 'Cross-date UTC/+08 regression' }
# An error followed by empty output and shell exit0 is not query success/absence.
$query = @{ shellExit = 0; cimError = 'Invalid query'; rows = @(); outputComplete = $false }
$absenceProven = $query.shellExit -eq 0 -and -not $query.cimError -and $query.outputComplete -and $query.rows.Count -eq 0
if ($absenceProven) { throw 'Query error was incorrectly classified as absence' }
@{ oldMatches = @($old | ForEach-Object { $_.pid }); correctedMatches = @($correct | ForEach-Object { $_.pid }); absenceProven = $absenceProven;
    utc = @($rows | ForEach-Object { ([DateTimeOffset]$_.created).UtcDateTime.ToString('o') }) } | ConvertTo-Json -Compress
