$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$pin = Get-Content "$PSScriptRoot/host-artifact-lock.json" -Raw | ConvertFrom-Json
$source = (Resolve-Path ./upstream).Path
if ((git -C $source rev-parse HEAD) -ne $pin.commit) { throw 'Unexpected engine revision' }

Push-Location $source
try {
    python scripts/bootstrap.py
    $sdk = Join-Path $source '.tools/dotnet/dotnet.exe'
    & $sdk restore src/NEngine.Cli --locked-mode
    & $sdk build src/NEngine.Cli -c Release -m:1 --no-restore -p:ContinuousIntegrationBuild=true `
        -p:UseSharedCompilation=false
    ./ne.ps1 data
} finally {
    Pop-Location
}

$version = $pin.dotnetVersion
$archive = Join-Path $env:RUNNER_TEMP "dotnet-runtime-$version-win-x64.zip"
$url = "https://builds.dotnet.microsoft.com/dotnet/Runtime/$version/dotnet-runtime-$version-win-x64.zip"
Invoke-WebRequest $url -OutFile $archive
& "$PSScriptRoot/stage-host-artifact.ps1" -Source $source -RuntimeArchive $archive `
    -CandidateLock "$PSScriptRoot/host-artifact-lock.json" -CliEvidence "$PSScriptRoot/host-cli-files.json" `
    -RuntimeReviewDirectory (Join-Path $env:RUNNER_TEMP 'runtime-review')
