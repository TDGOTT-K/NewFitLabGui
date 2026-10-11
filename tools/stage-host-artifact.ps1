param([Parameter(Mandatory)][string]$Source)
# One-time provisioning only. Never run this from GUI CI or against a shared checkout.
$ErrorActionPreference = 'Stop'
$commit = '2469ce99e9351601cd6fdfa421e5d408f25d5fc8'
$destination = 'D:/AI/ar-gui/host-runtimes/newfitlab-2469ce99'
$runtimeUrl = 'https://builds.dotnet.microsoft.com/dotnet/Runtime/10.0.12/dotnet-runtime-10.0.12-win-x64.zip'
$runtimeSha512 = '844fa99e16fd6f44e0a7c29def7a82d7846902334d6a955248a9519a4dddb3f5acceb9c9223bef69f8c83b8ae2417537e5b76dddf79fb7117dc85b5039bc1297'
$sourceSha256 = 'ae0c9a8f2b695f3d425fa32db3f6087e6c8e7094e016d9c7f78b147a30a182d2'
$dataSha256 = '35792c23262b1c6b13d73e27cd25101e1880830121d0555986f04c2e0f5f81ad'
$cliSha256 = '5a18644ba0c435b07e0ab48e0e3ab89de7b7322f54ea1ccf628ebac1c8a05c2e'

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
& node "$PSScriptRoot/verify-host-artifact.cjs" --cli-output $cli
if ($LASTEXITCODE -ne 0) { throw 'CLI output does not match independently reviewed complete build evidence' }
if ((Get-Item -LiteralPath $sde).Length -ne 99102935 -or
    (Get-Item -LiteralPath $data).Length -ne 14287027) { throw 'Wrong public data size' }
# Reject links rather than copying content from outside the reviewed sources.
Get-ChildItem -LiteralPath $cli -Recurse -Force | ForEach-Object {
    if ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Linked CLI source: $($_.FullName)" }
}
if (Test-Path -LiteralPath $destination) { throw 'Destination exists; do not overwrite a reviewed artifact' }
New-Item -ItemType Directory -Path "$destination/provenance", "$destination/data", "$destination/schema" | Out-Null
Copy-Item -LiteralPath $cli -Destination "$destination/cli" -Recurse
Copy-Item -LiteralPath $data -Destination "$destination/data/3503375.bin"
Copy-Item -LiteralPath "$Source/src/NEngine.Host/Fitting/fit-eval-v1.schema.json" -Destination "$destination/schema/fit-eval-v1.schema.json"
Copy-Item -LiteralPath "$Source/src/NEngine.Host/Fitting/FitEvalContract.cs" -Destination "$destination/provenance/FitEvalContract.cs"
Copy-Item -LiteralPath "$Source/data/source-lock.json" -Destination "$destination/provenance/source-lock.json"
Copy-Item -LiteralPath "$Source/global.json" -Destination "$destination/provenance/global.json"
Copy-Item -LiteralPath "$Source/scripts/bootstrap.py" -Destination "$destination/provenance/bootstrap.py"

# Fresh complete Microsoft distribution, not a copy of shared SDK/workload configuration.
$archive = "$destination/provenance/dotnet-runtime-10.0.12-win-x64.zip"
Invoke-WebRequest -Uri $runtimeUrl -OutFile $archive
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
        command = 'dotnet build src/NEngine.Cli -c Release -m:1 --nologo -v:minimal -p:RestoreLockedMode=true -p:UseSharedCompilation=false'
        evidence = 'https://github.com/TDGOTT-K/NewFitLabGui/pull/22'
        cliSha256 = $cliSha256
    }
    dotnet = [ordered]@{ version = '10.0.12'; rid = 'win-x64'; url = $runtimeUrl; sha512 = $runtimeSha512 }
    data = [ordered]@{ build = 3503375; sourceBytes = 99102935; sourceSha256 = $sourceSha256; bytes = 14287027; sha256 = $dataSha256 }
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
