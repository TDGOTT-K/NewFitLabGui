param([Parameter(Mandatory)][string]$Source, [Parameter(Mandatory)][string]$RuntimeArchive)
# One-time provisioning only. Never run this from GUI CI or against a shared checkout.
$ErrorActionPreference = 'Stop'
$commit = 'fe8286417b6211ae4e39138646937d80fe6a55bb'
$destination = 'D:/AI/ar-gui/host-runtimes/newfitlab-fe828641'
$runtimeUrl = 'https://builds.dotnet.microsoft.com/dotnet/Runtime/10.0.12/dotnet-runtime-10.0.12-win-x64.zip'
$runtimeSha512 = '844fa99e16fd6f44e0a7c29def7a82d7846902334d6a955248a9519a4dddb3f5acceb9c9223bef69f8c83b8ae2417537e5b76dddf79fb7117dc85b5039bc1297'
$sourceSha256 = 'ae0c9a8f2b695f3d425fa32db3f6087e6c8e7094e016d9c7f78b147a30a182d2'
$evidence = Get-Content -LiteralPath "$PSScriptRoot/host-cli-files.json" -Raw | ConvertFrom-Json
if ($evidence.commit -ne $commit -or $evidence.sdk -ne '10.0.401') { throw 'Wrong independently reproduced CLI evidence' }
$cliSha256 = ($evidence.files | Where-Object path -eq 'NEngine.Cli.dll').sha256
# Populated only after the exact merged importer reimports the pinned public source in isolation.
$dataSha256 = '9de8d06cbb2fcd623704b2a4120ffb358cab08b34a402bd66a3658b2951650e0'
$dataBytes = 32594851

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
$cli = Join-Path $Source 'src/NEngine.Cli/bin/Release/net10.0'
$data = Join-Path $Source '.cache/static/3503375.bin'
$sde = Join-Path $Source '.cache/sde/eve-online-static-data-3503375-jsonl.zip'
Assert-Hash "$cli/NEngine.Cli.dll" 'SHA256' $cliSha256
Assert-Hash $data 'SHA256' $dataSha256
Assert-Hash $sde 'SHA256' $sourceSha256
& node "$PSScriptRoot/verify-host-artifact.cjs" --cli-output $cli --commit $commit --sdk '10.0.401'
if ($LASTEXITCODE -ne 0) { throw 'CLI output does not match independently reviewed complete build evidence' }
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
$reviewRuntime = Join-Path $Source '.tools/review-runtime'
if (Test-Path -LiteralPath $reviewRuntime) { throw 'Runtime review directory exists; use a fresh isolated source' }
Expand-Archive -LiteralPath $RuntimeArchive -DestinationPath $reviewRuntime
$runtimeList = & "$reviewRuntime/dotnet.exe" --list-runtimes
if ($LASTEXITCODE -ne 0 -or $runtimeList -notmatch 'Microsoft.NETCore.App 10.0.12 ') { throw 'Official runtime is incompatible' }
if (Test-Path -LiteralPath $destination) { throw 'Destination exists; do not overwrite a reviewed artifact' }
New-Item -ItemType Directory -Path "$destination/provenance", "$destination/data", "$destination/schema" | Out-Null
Copy-Item -LiteralPath $cli -Destination "$destination/cli" -Recurse
Copy-Item -LiteralPath $data -Destination "$destination/data/3503375.bin"
Copy-Item -LiteralPath "$Source/src/NEngine.Host/Fitting/fit-eval-v1.schema.json" -Destination "$destination/schema/fit-eval-v1.schema.json"
Copy-Item -LiteralPath "$Source/src/NEngine.Host/Fitting/FitEvalContract.cs" -Destination "$destination/provenance/FitEvalContract.cs"
Copy-Item -LiteralPath "$Source/src/NEngine.Host/Fitting/FittingCatalog.cs" -Destination "$destination/provenance/FittingCatalog.cs"
Copy-Item -LiteralPath "$PSScriptRoot/host-cli-files.json" -Destination "$destination/provenance/host-cli-files.json"
Copy-Item -LiteralPath "$Source/data/source-lock.json" -Destination "$destination/provenance/source-lock.json"
Copy-Item -LiteralPath "$Source/global.json" -Destination "$destination/provenance/global.json"
Copy-Item -LiteralPath "$Source/scripts/bootstrap.py" -Destination "$destination/provenance/bootstrap.py"

# Fresh complete Microsoft distribution, not a copy of shared SDK/workload configuration.
$archive = "$destination/provenance/dotnet-runtime-10.0.12-win-x64.zip"
Copy-Item -LiteralPath $RuntimeArchive -Destination $archive
Assert-Hash $archive 'SHA512' $runtimeSha512
Expand-Archive -LiteralPath $archive -DestinationPath "$destination/dotnet"
$runtimeList = & "$destination/dotnet/dotnet.exe" --list-runtimes
if ($LASTEXITCODE -ne 0 -or $runtimeList -notmatch 'Microsoft.NETCore.App 10.0.12 ') {
    throw 'Staged runtime is incompatible'
}
$provenance = [ordered]@{
    format = 1
    repository = 'https://github.com/TDGOTT-K/NewFitlab'
    commit = $commit
    schemaVersion = 'fit-eval-v1'
    engineVersion = '0.1.0'
    build = [ordered]@{
        sdk = '10.0.401'
        command = $evidence.buildCommand
        evidence = $evidence.evidence
        cliSha256 = $cliSha256
    }
    dotnet = [ordered]@{ version = '10.0.12'; rid = 'win-x64'; url = $runtimeUrl; sha512 = $runtimeSha512 }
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
