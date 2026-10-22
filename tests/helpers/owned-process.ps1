param([Parameter(Mandatory)][int]$OwnedProcessId, [Parameter(Mandatory)][string]$ExpectedExecutable,
    [Parameter(Mandatory)][long]$ExpectedCreationMilliseconds)
$ErrorActionPreference = 'Stop'
$held = $null
$owned = $false
$armed = $false
try {
    # Open and retain the real main process handle BEFORE the test body can quit.
    # Later termination never resolves a PID again and never enumerates descendants.
    $held = [Diagnostics.Process]::GetProcessById($OwnedProcessId)
    $null = $held.SafeHandle
    $executable = $held.MainModule.FileName
    if (-not [StringComparer]::OrdinalIgnoreCase.Equals($executable, $ExpectedExecutable)) { throw 'Actual main executable mismatch; no termination authorized' }
    $creation = [DateTimeOffset]$held.StartTime.ToUniversalTime()
    if ($creation.ToUnixTimeMilliseconds() -ne $ExpectedCreationMilliseconds) { throw 'Actual main creation time mismatch; no termination authorized' }
    $identity = @{ pid = $held.Id; startTicks = $creation.UtcTicks.ToString(); executable = $executable;
        creationMilliseconds = $creation.ToUnixTimeMilliseconds() }
    $owned = $true
    [Console]::Out.WriteLine((@{ event = 'owned'; identity = $identity } | ConvertTo-Json -Compress))
    # Console.In is a SyncTextReader: its ReadLineAsync can synchronously block
    # before HasExited is observed. A real pipe StreamReader stays asynchronous.
    $inputReader = [IO.StreamReader]::new([Console]::OpenStandardInput())
    $command = $inputReader.ReadLineAsync()
    while (-not $held.HasExited) {
        if ($command.IsCompleted) {
            $line = $command.GetAwaiter().GetResult()
            if ($line -eq "arm:$($identity.pid):$($identity.startTicks)") {
                $armed = $true
                [Console]::Out.WriteLine((@{ event = 'armed'; identity = $identity } | ConvertTo-Json -Compress))
            }
            elseif (($line -eq 'terminate' -or $null -eq $line) -and $armed) {
                # EOF is also failure teardown: do not orphan the owned app if
                # the test worker exits before its finally/afterEach runs.
                $held.Kill($false)
                if (-not $held.WaitForExit(3000)) { throw 'Held main did not exit after termination' }
            }
            elseif ($null -eq $line) {
                # A late holder may open a handle after controller setup failed.
                # Without its exact-creation acknowledgement it must NOT kill.
                [Console]::Out.WriteLine((@{ event = 'released-unarmed'; identity = $identity } | ConvertTo-Json -Compress))
                return
            }
            else { throw 'Unexpected owned-process command' }
            $command = $inputReader.ReadLineAsync()
        }
        [Threading.Thread]::Sleep(20)
    }
    [Console]::Out.WriteLine((@{ event = 'exit'; identity = $identity; code = $held.ExitCode } | ConvertTo-Json -Compress))
} catch {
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
}
