param([Parameter(Mandatory)][string]$Source, [Parameter(Mandatory)][string]$Rebuild)
# Read-only independent evidence comparison. Neither ignored output alone nor git status
# authenticates a build. Use two fresh exact clones and separate locked restore caches.
$ErrorActionPreference = 'Stop'
$commit = '411430f9433fff3971fb55bfa53fbd4441c5170b'
$roots = @((Resolve-Path -LiteralPath $Source).Path, (Resolve-Path -LiteralPath $Rebuild).Path)
if ($roots[0] -eq $roots[1]) { throw 'Independent source directories required' }
$inventories = @()
foreach ($root in $roots) {
    if ((git -C $root rev-parse HEAD) -ne $commit -or $LASTEXITCODE -ne 0) { throw 'Wrong exact source commit' }
    $changes = git --no-optional-locks -C $root status --porcelain --untracked-files=normal
    if ($LASTEXITCODE -ne 0 -or $changes) { throw 'Source must be clean' }
    $sdk = Get-Content -LiteralPath "$root/global.json" -Raw | ConvertFrom-Json
    if ($sdk.sdk.version -ne '10.0.401') { throw 'Wrong SDK source lock' }
    $output = Join-Path $root 'src/NEngine.Cli/bin/Release/net10.0'
    $files = @(Get-ChildItem -LiteralPath $output -Recurse -File -Force | Sort-Object FullName | ForEach-Object {
        if ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked output' }
        [ordered]@{ path = [IO.Path]::GetRelativePath($output, $_.FullName).Replace('\', '/')
            bytes = $_.Length; sha256 = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant() }
    })
    if (-not $files.Count) { throw 'Missing build output' }
    $inventories += ,$files
}
if (($inventories[0] | ConvertTo-Json -Depth 5 -Compress) -cne ($inventories[1] | ConvertTo-Json -Depth 5 -Compress)) {
    throw 'Independent complete CLI rebuild did not reproduce all output bytes'
}
[ordered]@{
    format = 1; commit = $commit; sdk = '10.0.401'
    evidence = 'Two fresh exact detached clones; independent fresh locked NuGet restores; complete Release output byte-for-byte identical before staging.'
    buildCommand = 'dotnet build src/NEngine.Cli -c Release -t:Rebuild -m:1 --nologo -v:minimal -p:RestoreLockedMode=true -p:UseSharedCompilation=false -p:ContinuousIntegrationBuild=true -p:PathMap=<isolated-source>=C:\newfitlab-reviewed\411430f9'
    pathMap = 'Resolved Windows source paths map to the same review-only debug/source prefix. No source or engine logic changes.'
    files = $inventories[1]
} | ConvertTo-Json -Depth 10
