param([Parameter(Mandatory)][int]$OwnedProcessId, [Parameter(Mandatory)][string]$ExpectedExecutable,
    [Parameter(Mandatory)][long]$ExpectedCreationMilliseconds)
$ErrorActionPreference = 'Stop'
$stageClock = [Diagnostics.Stopwatch]::StartNew()
function Write-HolderStage([string]$Stage) {
    # Do not use ConvertTo-Json here: its first module load is itself timed below.
    # Only fixed stage names and this holder's own timings are emitted to stderr.
    try {
        $stageProcess = [Diagnostics.Process]::GetCurrentProcess()
        try {
            $stageCpuTicks = $stageProcess.TotalProcessorTime.Ticks
            $stageProcessStartUtcTicks = $stageProcess.StartTime.ToUniversalTime().Ticks
        } finally { $stageProcess.Dispose() }
        [Console]::Error.WriteLine('{"source":"owned-process-stage","stage":"' + $Stage +
            '","holderPid":' + $PID + ',"elapsedTicks":"' + $stageClock.ElapsedTicks +
            '","frequency":"' + [Diagnostics.Stopwatch]::Frequency + '","utcTicks":"' + [DateTime]::UtcNow.Ticks +
            '","cpuTicks":"' + $stageCpuTicks + '","processStartUtcTicks":"' + $stageProcessStartUtcTicks + '"}')
    } catch { # Diagnostic failure must not change the holder protocol or cleanup.
    }
}
Write-HolderStage 'holder-entry'
$held = $null
$owned = $false
$armed = $false
try {
    # Open and retain the real main process handle BEFORE the test body can quit.
    # Later termination never resolves a PID again and never enumerates descendants.
    $held = [Diagnostics.Process]::GetProcessById($OwnedProcessId)
    $null = $held.SafeHandle
    Write-HolderStage 'handle-opened'
    $executable = $held.MainModule.FileName
    Write-HolderStage 'executable-read'
    if (-not [StringComparer]::OrdinalIgnoreCase.Equals($executable, $ExpectedExecutable)) { throw 'Actual main executable mismatch; no termination authorized' }
    $creation = [DateTimeOffset]$held.StartTime.ToUniversalTime()
    Write-HolderStage 'creation-read'
    if ($creation.ToUnixTimeMilliseconds() -ne $ExpectedCreationMilliseconds) { throw 'Actual main creation time mismatch; no termination authorized' }
    $identity = @{ pid = $held.Id; startTicks = $creation.UtcTicks.ToString(); executable = $executable;
        creationMilliseconds = $creation.ToUnixTimeMilliseconds() }
    $owned = $true
    Write-HolderStage 'identity-validated'
    [Console]::Out.WriteLine((@{ event = 'owned'; identity = $identity } | ConvertTo-Json -Compress))
    Write-HolderStage 'owned-emitted'
    # Console.In is a SyncTextReader: its ReadLineAsync can synchronously block
    # before HasExited is observed. A real pipe StreamReader stays asynchronous.
    $inputReader = [IO.StreamReader]::new([Console]::OpenStandardInput())
    $command = $inputReader.ReadLineAsync()
    while (-not $held.HasExited) {
        if ($command.IsCompleted) {
            $line = $command.GetAwaiter().GetResult()
            if ($line -eq "arm:$($identity.pid):$($identity.startTicks)") {
                $armed = $true
                Write-HolderStage 'arm-received'
                [Console]::Out.WriteLine((@{ event = 'armed'; identity = $identity } | ConvertTo-Json -Compress))
                Write-HolderStage 'armed-emitted'
            }
            elseif (($line -eq 'terminate' -or $null -eq $line) -and $armed) {
                # EOF is also failure teardown: do not orphan the owned app if
                # the test worker exits before its finally/afterEach runs.
                Write-HolderStage 'termination-requested'
                $held.Kill($false)
                if (-not $held.WaitForExit(3000)) { throw 'Held main did not exit after termination' }
            }
            elseif ($null -eq $line) {
                # A late holder may open a handle after controller setup failed.
                # Without its exact-creation acknowledgement it must NOT kill.
                Write-HolderStage 'unarmed-eof'
                [Console]::Out.WriteLine((@{ event = 'released-unarmed'; identity = $identity } | ConvertTo-Json -Compress))
                return
            }
            else { throw 'Unexpected owned-process command' }
            $command = $inputReader.ReadLineAsync()
        }
        [Threading.Thread]::Sleep(20)
    }
    Write-HolderStage 'main-exit-observed'
    [Console]::Out.WriteLine((@{ event = 'exit'; identity = $identity; code = $held.ExitCode } | ConvertTo-Json -Compress))
    Write-HolderStage 'exit-emitted'
} catch {
    Write-HolderStage 'holder-failed'
    [Console]::Error.WriteLine($_.Exception.ToString())
    if ($owned -and $armed -and $null -ne $held -and -not $held.HasExited) {
        try {
            $held.Kill($false)
            if (-not $held.WaitForExit(3000)) { [Console]::Error.WriteLine('Held main remains alive after failure cleanup') }
        } catch { [Console]::Error.WriteLine($_.Exception.ToString()) }
    }
    if ($owned -and $null -ne $held -and $held.HasExited) {
        # Preserve actual main exit evidence even though holder/setup failed.
        [Console]::Out.WriteLine((@{ event = 'exit'; identity = $identity; code = $held.ExitCode } | ConvertTo-Json -Compress))
    }
    exit 1
} finally {
    if ($null -ne $held) { $held.Dispose() }
    Write-HolderStage 'holder-finished'
}
