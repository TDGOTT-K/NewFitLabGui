param(
    [Parameter(Mandatory)][string]$Source,
    [Parameter(Mandatory)][string]$RuntimeArchive,
    [Parameter(Mandatory)][string]$CandidateLock,
    [Parameter(Mandatory)][string]$CliEvidence,
    [Parameter(Mandatory)][string]$RuntimeReviewDirectory
)
# One-time provisioning only. Never run this from GUI CI or against a shared checkout.
# Backend provisioning owns the isolated build/import. This script does neither.
# Every destination is fresh; originals and partial failures are retained, never cleaned up.
$ErrorActionPreference = 'Stop'
$CandidateLock = (Resolve-Path -LiteralPath $CandidateLock).Path
$CliEvidence = (Resolve-Path -LiteralPath $CliEvidence).Path
$pin = Get-Content -LiteralPath $CandidateLock -Raw | ConvertFrom-Json
$evidence = Get-Content -LiteralPath $CliEvidence -Raw | ConvertFrom-Json
$commit = $pin.commit
$destination = $pin.root
$runtimeUrl = "https://builds.dotnet.microsoft.com/dotnet/Runtime/$($pin.dotnetVersion)/dotnet-runtime-$($pin.dotnetVersion)-win-x64.zip"
$runtimeSha512 = $pin.dotnetArchiveSha512
$sourceSha256 = $pin.dataSourceSha256
$cliSha256 = ($evidence.files | Where-Object path -eq 'NEngine.Cli.dll').sha256
# Populated only after the exact merged importer reimports the pinned public source in isolation.
$dataSha256 = $pin.dataSha256
$dataBytes = $pin.dataBytes

function Assert-Hash([string]$Path, [string]$Algorithm, [string]$Expected) {
    if ((Get-FileHash -LiteralPath $Path -Algorithm $Algorithm).Hash.ToLowerInvariant() -ne $Expected) {
        throw "Hash mismatch: $Path"
    }
}

$Source = (Resolve-Path -LiteralPath $Source).Path
$revision = git -C $Source rev-parse HEAD
if ($LASTEXITCODE -ne 0 -or $revision -ne $commit) { throw 'Wrong upstream commit' }
$changes = git --no-optional-locks -C $Source status --porcelain --untracked-files=normal
if ($LASTEXITCODE -ne 0 -or $changes) { throw 'Upstream source must be clean' }
& node "$PSScriptRoot/verify-host-artifact.cjs" --staging-inputs $Source $CandidateLock $CliEvidence
if ($LASTEXITCODE -ne 0) { throw 'Candidate inputs differ from full independently reviewed evidence' }
$cli = Join-Path $Source 'src/NEngine.Cli/bin/Release/net10.0'
$data = Join-Path $Source '.cache/static/3503375.bin'
$sde = Join-Path $Source '.cache/sde/eve-online-static-data-3503375-jsonl.zip'
Assert-Hash "$cli/NEngine.Cli.dll" 'SHA256' $cliSha256
Assert-Hash $data 'SHA256' $dataSha256
Assert-Hash $sde 'SHA256' $sourceSha256
if ((Get-Item -LiteralPath $sde).Length -ne 99102935 -or
    (Get-Item -LiteralPath $data).Length -ne $dataBytes) { throw 'Wrong public data size' }
# Reject links rather than copying content from outside the reviewed sources.
Get-ChildItem -LiteralPath $cli -Recurse -Force | ForEach-Object {
    if ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Linked CLI source: $($_.FullName)" }
}
# Revalidate the complete official ZIP, even when reused read-only from the old artifact.
# Extract/check compatibility in isolation BEFORE creating the persistent destination.
$RuntimeArchive = (Resolve-Path -LiteralPath $RuntimeArchive).Path
Assert-Hash $RuntimeArchive 'SHA512' $runtimeSha512
$reviewRuntime = [IO.Path]::GetFullPath($RuntimeReviewDirectory)
if ($reviewRuntime.StartsWith($Source.TrimEnd('\', '/') + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase) -or
    $reviewRuntime.Equals($Source, [StringComparison]::OrdinalIgnoreCase) -or
    $reviewRuntime.StartsWith([IO.Path]::GetFullPath('D:/AI/ar-gui/host-runtimes').TrimEnd('\', '/') + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Runtime review must be isolated outside upstream source and persistent artifacts'
}
if (Test-Path -LiteralPath $reviewRuntime) { throw 'Runtime review directory exists; use a fresh destination' }
if (Test-Path -LiteralPath $destination) { throw 'Destination exists; do not overwrite a reviewed artifact' }
Expand-Archive -LiteralPath $RuntimeArchive -DestinationPath $reviewRuntime
$runtimeList = & "$reviewRuntime/dotnet.exe" --list-runtimes
if ($LASTEXITCODE -ne 0 -or !($runtimeList | Where-Object { $_ -match "^Microsoft.NETCore.App $([regex]::Escape($pin.dotnetVersion)) " })) { throw 'Official runtime is incompatible' }
if (Test-Path -LiteralPath $destination) { throw 'Destination exists; do not overwrite a reviewed artifact' }
New-Item -ItemType Directory -Path "$destination/provenance", "$destination/data", "$destination/schema" | Out-Null
Copy-Item -LiteralPath $cli -Destination "$destination/cli" -Recurse
Copy-Item -LiteralPath $data -Destination "$destination/data/3503375.bin"
foreach ($schemaFile in $pin.schemaFiles) {
    Copy-Item -LiteralPath (Join-Path "$Source/src/NEngine.Host/Fitting" $schemaFile.path) -Destination (Join-Path "$destination/schema" $schemaFile.path)
    Assert-Hash (Join-Path "$destination/schema" $schemaFile.path) 'SHA256' $schemaFile.sha256
}
Copy-Item -LiteralPath "$Source/src/NEngine.Host/Fitting/FitEvalContract.cs" -Destination "$destination/provenance/FitEvalContract.cs"
Copy-Item -LiteralPath "$Source/src/NEngine.Host/Fitting/FittingCatalog.cs" -Destination "$destination/provenance/FittingCatalog.cs"
Copy-Item -LiteralPath $CliEvidence -Destination "$destination/provenance/host-cli-files.json"
Copy-Item -LiteralPath "$Source/data/source-lock.json" -Destination "$destination/provenance/source-lock.json"
Copy-Item -LiteralPath "$Source/global.json" -Destination "$destination/provenance/global.json"
Copy-Item -LiteralPath "$Source/scripts/bootstrap.py" -Destination "$destination/provenance/bootstrap.py"

# Fresh complete Microsoft distribution, not a copy of shared SDK/workload configuration.
$archive = "$destination/provenance/dotnet-runtime-$($pin.dotnetVersion)-win-x64.zip"
Copy-Item -LiteralPath $RuntimeArchive -Destination $archive
Assert-Hash $archive 'SHA512' $runtimeSha512
Expand-Archive -LiteralPath $archive -DestinationPath "$destination/dotnet"
$runtimeList = & "$destination/dotnet/dotnet.exe" --list-runtimes
if ($LASTEXITCODE -ne 0 -or !($runtimeList | Where-Object { $_ -match "^Microsoft.NETCore.App $([regex]::Escape($pin.dotnetVersion)) " })) {
    throw 'Staged runtime is incompatible'
}
$provenance = [ordered]@{
    format = 1
    repository = 'https://github.com/TDGOTT-K/NewFitlab'
    commit = $commit
    schemaVersion = $pin.schemaVersion
    engineVersion = $pin.engineVersion
    build = [ordered]@{
        sdk = $pin.sdk
        command = $evidence.buildCommand
        evidence = $evidence.evidence
        cliSha256 = $cliSha256
    }
    dotnet = [ordered]@{ version = $pin.dotnetVersion; rid = 'win-x64'; url = $runtimeUrl; sha512 = $runtimeSha512 }
    data = [ordered]@{ build = 3503375; sourceBytes = 99102935; sourceSha256 = $sourceSha256; bytes = $dataBytes; sha256 = $dataSha256
        importerCommit = $commit; command = 'dotnet tools/NEngine.DataTool/bin/Release/net10.0/NEngine.DataTool.dll import <pinned-public-sde.zip> 3503375 .cache/static/3503375.bin' }
}
$provenance | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath "$destination/provenance.json" -Encoding utf8NoBOM
$manifest = [ordered]@{
    format = 1
    files = @(Get-ChildItem -LiteralPath $destination -Recurse -File -Force | Sort-Object FullName | ForEach-Object {
        [ordered]@{
            path = [IO.Path]::GetRelativePath($destination, $_.FullName).Replace('\', '/')
            bytes = $_.Length
            sha256 = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
        }
    })
}
$manifest | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath "$destination/manifest.json" -Encoding utf8NoBOM
Get-FileHash -LiteralPath "$destination/manifest.json" -Algorithm SHA256 | Format-List
Write-Output "Staged $($manifest.files.Count) files. Review provenance and pin the manifest digest before CI use."
