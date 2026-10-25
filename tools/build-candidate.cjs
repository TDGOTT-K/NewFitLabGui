// Local #134 portable candidate preparation only. No workflow, pin, installer,
// machine configuration or native-window execution is performed by this tool.
const { createHash } = require('node:crypto')
const fs = require('node:fs/promises')
const { createReadStream } = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { pathToFileURL } = require('node:url')
const { verifyArtifact } = require('./verify-host-artifact.cjs')

async function sha256(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}
async function inventory(root, prefix = '') {
  const stat = await fs.lstat(root)
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Candidate directory must not be linked')
  const files = []
  for (const name of (await fs.readdir(root)).sort()) {
    const file = path.join(root, name), info = await fs.lstat(file), relative = prefix + name
    if (info.isSymbolicLink()) throw new Error(`Linked candidate entry: ${relative}`)
    if (info.isDirectory()) files.push(...await inventory(file, relative + '/'))
    else if (info.isFile()) files.push({ path: relative, bytes: info.size, sha256: await sha256(file) })
    else throw new Error(`Nonregular candidate entry: ${relative}`)
  }
  return files
}
async function verifyCandidate(root, entries) {
  const actual = await inventory(root)
  const payload = actual.filter(entry => !['candidate.manifest.json', 'Start-Candidate.ps1'].includes(entry.path))
  // The default isolated profile is created only at deliberate user launch, not
  // part of a prepared candidate's immutable inventory.
  if (JSON.stringify(payload) !== JSON.stringify(entries)) throw new Error('Candidate payload inventory/hash mismatch')
}
function launcher(manifestHash) {
  if (!/^[a-f0-9]{64}$/.test(manifestHash)) throw new Error('Invalid manifest digest')
  return `# CANDIDATE ONLY: native focus/preload/full visual/fullpack gates still pending.
# Deliberate manual launch opens a real window. Automated validation must not run
# this entry on the user's desktop. No execution-policy or sandbox bypass.
$ErrorActionPreference = 'Stop'
$candidateRoot = $PSScriptRoot
$manifestPath = Join-Path $candidateRoot 'candidate.manifest.json'
if ((Get-FileHash -LiteralPath $manifestPath -Algorithm SHA256).Hash.ToLowerInvariant() -ne '${manifestHash}') { throw 'Candidate manifest changed' }
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
foreach ($entry in $manifest.files) {
  $target = Join-Path $candidateRoot $entry.path
  $item = Get-Item -LiteralPath $target -Force
  if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $item.PSIsContainer -or $item.Length -ne $entry.bytes -or (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant() -ne $entry.sha256) { throw "Candidate changed: $($entry.path)" }
}
$hostRoot = $manifest.host.root
$env:DOTNET_ROOT = Join-Path $hostRoot 'dotnet'
$env:FITLAB_ENGINE_EXECUTABLE = Join-Path $hostRoot 'dotnet/dotnet.exe'
$env:FITLAB_ENGINE_DLL = Join-Path $hostRoot 'cli/NEngine.Cli.dll'
$env:FITLAB_ENGINE_CWD = $hostRoot
$env:NENGINE_STATIC = Join-Path $hostRoot 'data/3503375.bin'
# Independent candidate data only; never import an existing GUI or old save.
$env:FITLAB_GUI_DATA_ROOT = Join-Path $candidateRoot 'candidate-data'
Remove-Item Env:FITLAB_DEV_URL -ErrorAction SilentlyContinue
Remove-Item Env:FITLAB_MARKET_CONSENT -ErrorAction SilentlyContinue
$runtime = Join-Path $candidateRoot 'runtime/electron.exe'
$app = Join-Path $candidateRoot 'app'
# Reuse the unchanged complete artifact verifier, under this actual launch
# account, before opening any UI. This Node-mode preflight has no window.
$env:ELECTRON_RUN_AS_NODE = '1'
try {
  $startInfo = New-Object System.Diagnostics.ProcessStartInfo
  $startInfo.FileName = $runtime
  $startInfo.Arguments = '"' + (Join-Path $app 'tools/verify-host-artifact.cjs') + '"'
  $startInfo.WorkingDirectory = $app
  $startInfo.UseShellExecute = $false
  $startInfo.CreateNoWindow = $true
  $preflight = [System.Diagnostics.Process]::Start($startInfo)
  $preflight.WaitForExit()
  if ($preflight.ExitCode -ne 0) { throw 'Fixed Host preflight failed; no GUI started' }
} finally { Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue }
$startInfo.Arguments = '"' + $app + '"'
$gui = [System.Diagnostics.Process]::Start($startInfo)
$gui.WaitForExit()
exit $gui.ExitCode
`.replace(/\n/g, '\r\n')
}
async function buildCandidate(repoRoot, destination, electronZip) {
  const git = (...args) => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', windowsHide: true }).trim()
  if (git('status', '--porcelain', '--untracked-files=no')) throw new Error('Commit tracked candidate sources before packaging')
  const pkg = JSON.parse(await fs.readFile(path.join(repoRoot, 'package.json'), 'utf8'))
  const lock = require(path.join(repoRoot, 'tools/host-artifact-lock.json'))
  const version = pkg.devDependencies.electron, zipName = `electron-v${version}-win32-x64.zip`
  const checksums = JSON.parse(await fs.readFile(path.join(repoRoot, 'node_modules/electron/checksums.json'), 'utf8'))
  const npmLock = JSON.parse(await fs.readFile(path.join(repoRoot, 'package-lock.json'), 'utf8'))
  if (npmLock.packages['node_modules/electron'].version !== version || !checksums[zipName]) throw new Error('Electron pin/checksums unavailable')
  if (await sha256(electronZip) !== checksums[zipName]) throw new Error('Electron archive does not match pinned npm checksums')
  const artifactFiles = await verifyArtifact(lock.root)
  // No overwrite, merge, recursive removal or user-profile copying.
  await fs.mkdir(path.dirname(destination), { recursive: true })
  await fs.mkdir(destination)
  const runtime = path.join(destination, 'runtime'), app = path.join(destination, 'app')
  await fs.mkdir(runtime); await fs.mkdir(app)
  const { extract } = await import(pathToFileURL(path.join(repoRoot, 'node_modules/@electron-internal/extract-zip/index.js')).href)
  await extract(electronZip, { dir: runtime })
  if ((await fs.readFile(path.join(runtime, 'version'), 'utf8')).trim() !== version) throw new Error('Wrong extracted Electron version')
  const runtimeInventory = await inventory(runtime)
  if (!runtimeInventory.some(file => file.path === 'electron.exe') || !runtimeInventory.some(file => file.path === 'LICENSES.chromium.html')) throw new Error('Incomplete Electron distribution')
  const sources = git('ls-files', 'desktop', 'public/app-icon.png').split('\n')
  if (sources.some(file => !(file.startsWith('desktop/') && file.endsWith('.cjs') || file === 'public/app-icon.png'))) throw new Error('Unexpected desktop runtime source')
  sources.push('tools/verify-host-artifact.cjs', 'tools/host-artifact-lock.json', 'tools/host-artifact-manifest.json', 'tools/host-cli-files.json')
  for (const file of sources) {
    const target = path.join(app, file)
    const source = path.join(repoRoot, file)
    if (!(await fs.lstat(source)).isFile() || (await fs.lstat(source)).isSymbolicLink()) throw new Error(`Invalid source: ${file}`)
    await fs.mkdir(path.dirname(target), { recursive: true }); await fs.copyFile(source, target)
  }
  // Inspect before copying; no linked or unreviewed data enters the bundle.
  const build = await inventory(path.join(repoRoot, 'dist'))
  for (const file of build) {
    const target = path.join(app, 'dist', file.path)
    await fs.mkdir(path.dirname(target), { recursive: true }); await fs.copyFile(path.join(repoRoot, 'dist', file.path), target)
  }
  await fs.writeFile(path.join(app, 'package.json'), JSON.stringify({ name: pkg.name, version: pkg.version,
    private: true, type: pkg.type, main: pkg.main, description: pkg.description }, null, 2) + '\n', { flag: 'wx' })
  await fs.copyFile(path.join(repoRoot, 'tools/candidate-readme.md'), path.join(destination, 'README.md'))
  const manifest = { format: 1, candidate: true, nativeGates: 'pending', head: git('rev-parse', 'HEAD'), tree: git('rev-parse', 'HEAD^{tree}'),
    electron: { version, url: `https://github.com/electron/electron/releases/download/v${version}/${zipName}`,
      archiveSha256: checksums[zipName], npmIntegrity: npmLock.packages['node_modules/electron'].integrity, files: runtimeInventory.length },
    host: { ...lock, verifiedFiles: artifactFiles }, files: await inventory(destination) }
  const manifestPath = path.join(destination, 'candidate.manifest.json')
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
  await fs.writeFile(path.join(destination, 'Start-Candidate.ps1'), launcher(await sha256(manifestPath)), { flag: 'wx' })
  await verifyCandidate(destination, manifest.files)
  return { destination, head: manifest.head, tree: manifest.tree, payloadFiles: manifest.files.length,
    manifestSha256: await sha256(manifestPath), launcherSha256: await sha256(path.join(destination, 'Start-Candidate.ps1')) }
}
module.exports = { inventory, verifyCandidate, launcher, buildCandidate }
if (require.main === module) {
  const [destination, zip, ...extra] = process.argv.slice(2)
  if (!destination || !zip || extra.length || !path.isAbsolute(destination) || !path.isAbsolute(zip)) {
    throw new Error('Usage: node tools/build-candidate.cjs <new absolute destination> <pinned Electron win32-x64 zip>')
  }
  buildCandidate(path.resolve(__dirname, '..'), path.resolve(destination), zip).then(result => console.log(JSON.stringify(result, null, 2)))
    .catch(error => { console.error(error); process.exitCode = 1 })
}
