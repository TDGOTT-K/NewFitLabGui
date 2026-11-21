// Read-only preflight. The reviewed manifest digest is pinned in Git, not trusted from disk.
const { createHash } = require('node:crypto')
const { createReadStream } = require('node:fs')
const { lstat, readdir, readFile } = require('node:fs/promises')
const { join, resolve } = require('node:path')
const { spawnSync } = require('node:child_process')
const lock = require('./host-artifact-lock.json')
const legacyCommit = 'fe8286417b6211ae4e39138646937d80fe6a55bb'

async function hashFile(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

async function inventory(root, prefix = '') {
  const directory = await lstat(root)
  if (!directory.isDirectory() || directory.isSymbolicLink()) throw new Error('Linked/invalid artifact directory')
  const files = []
  for (const name of await readdir(root)) {
    const path = join(root, name), stat = await lstat(path), relative = prefix + name
    if (stat.isSymbolicLink()) throw new Error(`Linked artifact file: ${relative}`)
    if (stat.isDirectory()) files.push(...await inventory(path, relative + '/'))
    else if (stat.isFile()) files.push(relative)
    else throw new Error(`Non-regular artifact file: ${relative}`)
  }
  return files
}

function requiredFiles(pin) {
  return ['cli/NEngine.Cli.dll', 'cli/NEngine.Cli.exe', 'cli/NEngine.Cli.deps.json',
    'cli/NEngine.Cli.runtimeconfig.json', 'cli/NEngine.Host.dll', 'cli/NEngine.Data.dll',
    'cli/NEngine.Dogma.dll', 'cli/NEngine.Kernel.dll', 'cli/NEngine.Rules.Eve.dll',
    'cli/NEngine.Rules.Sample.dll', 'cli/NEngine.Scripting.dll', 'cli/ClearScript.Core.dll',
    'cli/ClearScript.V8.dll', 'cli/ClearScript.V8.ICUData.dll', 'cli/Newtonsoft.Json.dll',
    'cli/runtimes/win-x64/native/ClearScriptV8.win-x64.dll',
    'dotnet/dotnet.exe', `dotnet/host/fxr/${pin.dotnetVersion}/hostfxr.dll`,
    ...['coreclr.dll', 'hostpolicy.dll', 'System.Private.CoreLib.dll', 'Microsoft.NETCore.App.deps.json',
      'Microsoft.NETCore.App.runtimeconfig.json'].map(name => `dotnet/shared/Microsoft.NETCore.App/${pin.dotnetVersion}/${name}`),
    'dotnet/LICENSE.txt', 'dotnet/ThirdPartyNotices.txt', 'data/3503375.bin',
    ...schemaEntries(pin).map(file => 'schema/' + file.path), 'provenance.json', 'provenance/source-lock.json',
    'provenance/global.json', 'provenance/bootstrap.py', 'provenance/FitEvalContract.cs',
    'provenance/FittingCatalog.cs', 'provenance/host-cli-files.json',
    `provenance/dotnet-runtime-${pin.dotnetVersion}-win-x64.zip`]
}

function schemaEntries(pin) {
  // Compatibility is limited to the existing reviewed artifact, not future rotations.
  if (pin.schemaFiles === undefined && pin.commit === legacyCommit) return [{ path: 'fit-eval-v1.schema.json' }]
  if (!Array.isArray(pin.schemaFiles) || !pin.schemaFiles.length) throw new Error('Missing reviewed full schema inventory')
  const paths = new Set()
  for (const file of pin.schemaFiles) {
    if (!file || typeof file.path !== 'string' || !/^[a-z0-9][a-z0-9.-]*\.schema\.json$/.test(file.path) ||
      paths.has(file.path.toLowerCase()) || !Number.isSafeInteger(file.bytes) || file.bytes <= 0 ||
      !/^[a-f0-9]{64}$/.test(file.sha256)) throw new Error('Invalid/duplicate reviewed schema inventory')
    paths.add(file.path.toLowerCase())
  }
  if (!paths.has('fit-eval-v1.schema.json')) throw new Error('Missing fit schema from full inventory')
  return pin.schemaFiles
}

async function verifySchemaFiles(root, pin) {
  const files = schemaEntries(pin), actual = await inventory(root)
  if (JSON.stringify(actual.sort()) !== JSON.stringify(files.map(file => file.path).sort())) {
    throw new Error('Incomplete/unreviewed full schema inventory')
  }
  for (const file of files) {
    const path = join(root, file.path)
    if (file.sha256 && ((await lstat(path)).size !== file.bytes || await hashFile(path) !== file.sha256)) {
      throw new Error(`Unauthenticated schema: ${file.path}`)
    }
    const schema = JSON.parse(await readFile(path, 'utf8'))
    if (schema.$id !== `urn:newfitlab:${file.path.slice(0, -'.schema.json'.length)}`) throw new Error(`Incompatible schema identity: ${file.path}`)
  }
  return files.length
}

/** Fail a rotation until EVERY consumed contract is rebound to the actual candidate bytes. */
async function verifyConsumerSchemas(root, pin) {
  if (pin.commit === legacyCommit && pin.schemaFiles === undefined) return
  const reviewed = new Map(schemaEntries(pin).map(file => [file.path, file]))
  const contracts = join(__dirname, '../src/lib/engine/contracts')
  for (const name of await inventory(contracts)) {
    const file = reviewed.get(name)
    if (!file || await hashFile(join(contracts, name)) !== file.sha256) {
      throw new Error(`GUI contract not rebound to candidate schema: ${name}`)
    }
    if (await hashFile(join(root, 'schema', name)) !== file.sha256) throw new Error(`Candidate schema differs from GUI contract: ${name}`)
  }
}

/** Operator provisioning preflight; never builds/imports, writes source or trusts source binaries alone. */
async function verifyStagingInputs(source, pin, evidence) {
  if (!/^[a-f0-9]{40}$/.test(pin.commit) || pin.root?.replaceAll('\\', '/') !==
    `D:/AI/ar-gui/host-runtimes/newfitlab-${pin.commit}` || pin.schemaVersion !== 'fit-eval-v1' ||
    !/^10\.\d+\.\d+$/.test(pin.sdk) || !/^10\.\d+\.\d+$/.test(pin.dotnetVersion) ||
    typeof pin.engineVersion !== 'string' || !pin.engineVersion.length ||
    !/^[a-f0-9]{128}$/.test(pin.dotnetArchiveSha512) || !/^[a-f0-9]{64}$/.test(pin.dataSha256) ||
    !Number.isSafeInteger(pin.dataBytes) || pin.dataBytes <= 0 ||
    pin.dataBuild !== lock.dataBuild || pin.dataSourceBytes !== lock.dataSourceBytes ||
    pin.dataSourceSha256 !== lock.dataSourceSha256) throw new Error('Invalid reviewed staging candidate')
  if (!pin.schemaFiles) throw new Error('Staging requires full reviewed schema inventory')
  const sdk = JSON.parse(await readFile(join(source, 'global.json'), 'utf8'))
  const publicSource = JSON.parse(await readFile(join(source, 'data/source-lock.json'), 'utf8'))
  if (sdk.sdk?.version !== pin.sdk || publicSource.buildNumber !== pin.dataBuild ||
    publicSource.sha256 !== pin.dataSourceSha256 || publicSource.bytes !== pin.dataSourceBytes ||
    typeof evidence.buildCommand !== 'string' || !evidence.buildCommand.length ||
    typeof evidence.evidence !== 'string' || !evidence.evidence.length) throw new Error('Wrong source/SDK/independent build provenance')
  const schemaRoot = join(source, 'src/NEngine.Host/Fitting'), entries = schemaEntries(pin)
  const actual = (await inventory(schemaRoot)).filter(path => path.endsWith('.schema.json'))
  if (JSON.stringify(actual.sort()) !== JSON.stringify(entries.map(file => file.path).sort())) {
    throw new Error('Incomplete/unreviewed source schema inventory')
  }
  for (const file of entries) {
    const path = join(schemaRoot, file.path)
    if ((await lstat(path)).size !== file.bytes || await hashFile(path) !== file.sha256) throw new Error(`Unauthenticated source schema: ${file.path}`)
    const schema = JSON.parse(await readFile(path, 'utf8'))
    if (schema.$id !== `urn:newfitlab:${file.path.slice(0, -'.schema.json'.length)}`) throw new Error(`Incompatible source schema identity: ${file.path}`)
  }
  await verifyCliOutput(join(source, 'src/NEngine.Cli/bin/Release/net10.0'), evidence, pin)
  if (evidence.files.find(file => file.path === 'NEngine.Cli.dll')?.sha256 !== pin.cliSha256) throw new Error('Wrong independently reviewed CLI identity')
  for (const [path, bytes, digest] of [['.cache/static/3503375.bin', pin.dataBytes, pin.dataSha256],
    ['.cache/sde/eve-online-static-data-3503375-jsonl.zip', pin.dataSourceBytes, pin.dataSourceSha256]]) {
    const full = join(source, path), info = await lstat(full)
    if (!info.isFile() || info.isSymbolicLink() || info.size !== bytes || await hashFile(full) !== digest) throw new Error(`Unauthenticated public data input: ${path}`)
  }
  return entries.length
}

function manifestEntries(manifest) {
  if (manifest.format !== 1 || !Array.isArray(manifest.files) || !manifest.files.length) throw new Error('Invalid artifact manifest')
  const entries = new Map()
  for (const file of manifest.files) {
    if (typeof file.path !== 'string' || !/^[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*$/.test(file.path) ||
      file.path.split('/').some(part => part === '.' || part === '..') || file.path === 'manifest.json' ||
      entries.has(file.path.toLowerCase()) || !Number.isSafeInteger(file.bytes) || file.bytes < 0 ||
      !/^[a-f0-9]{64}$/.test(file.sha256)) throw new Error('Unsafe/duplicate artifact manifest entry')
    entries.set(file.path.toLowerCase(), file)
  }
  return entries
}

async function verifyCliOutput(root, evidence = require('./host-cli-files.json'), pin = lock) {
  if (evidence.commit !== pin.commit || evidence.sdk !== pin.sdk) throw new Error('Wrong CLI build evidence')
  const entries = manifestEntries(evidence), actual = await inventory(root)
  if (JSON.stringify(actual.sort()) !== JSON.stringify([...entries.values()].map(file => file.path).sort())) {
    throw new Error('Incomplete/unreviewed CLI output inventory')
  }
  for (const file of entries.values()) {
    const path = join(root, file.path)
    if ((await lstat(path)).size !== file.bytes || await hashFile(path) !== file.sha256) {
      throw new Error(`Unauthenticated CLI output: ${file.path}`)
    }
  }
  return entries.size
}

async function verifyArtifact(root, pin = lock) {
  const actual = await inventory(root)
  const manifestPath = join(root, 'manifest.json')
  if (await hashFile(manifestPath) !== pin.manifestSha256) throw new Error('Unreviewed/hash-invalid artifact manifest')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')), entries = manifestEntries(manifest)
  const expected = [...entries.values()].map(file => file.path).concat('manifest.json').sort()
  if (JSON.stringify(actual.sort()) !== JSON.stringify(expected)) throw new Error('Missing or unmanifested artifact files')
  for (const path of requiredFiles(pin)) if (!entries.has(path.toLowerCase())) throw new Error(`Incomplete artifact: ${path}`)
  for (const file of entries.values()) {
    const path = join(root, file.path)
    if ((await lstat(path)).size !== file.bytes || await hashFile(path) !== file.sha256) throw new Error(`Hash-invalid artifact: ${file.path}`)
  }
  await verifySchemaFiles(join(root, 'schema'), pin)
  const json = async path => JSON.parse(await readFile(join(root, path), 'utf8'))
  const provenance = await json('provenance.json'), source = await json('provenance/source-lock.json')
  const schema = await json('schema/fit-eval-v1.schema.json'), sdk = await json('provenance/global.json')
  const runtime = await json('cli/NEngine.Cli.runtimeconfig.json')
  if (provenance.format !== 1 || provenance.repository !== 'https://github.com/TDGOTT-K/NewFitlab' ||
    provenance.commit !== pin.commit || provenance.schemaVersion !== pin.schemaVersion ||
    provenance.engineVersion !== pin.engineVersion || provenance.build?.sdk !== pin.sdk ||
    provenance.build?.cliSha256 !== pin.cliSha256 || sdk.sdk?.version !== pin.sdk ||
    provenance.dotnet?.version !== pin.dotnetVersion || provenance.dotnet?.rid !== 'win-x64' ||
    provenance.dotnet?.sha512 !== pin.dotnetArchiveSha512 || provenance.data?.build !== pin.dataBuild ||
    provenance.data?.sourceSha256 !== pin.dataSourceSha256 || provenance.data?.sourceBytes !== pin.dataSourceBytes ||
    provenance.data?.sha256 !== pin.dataSha256 || provenance.data?.bytes !== pin.dataBytes ||
    provenance.data?.importerCommit !== pin.commit ||
    source.buildNumber !== pin.dataBuild || source.sha256 !== pin.dataSourceSha256 || source.bytes !== pin.dataSourceBytes ||
    schema.$id !== `urn:newfitlab:${pin.schemaVersion}` ||
    schema.$defs?.request?.properties?.schemaVersion?.const !== pin.schemaVersion ||
    schema.$defs?.response?.properties?.schemaVersion?.const !== pin.schemaVersion ||
    !['slots', 'hardpoints', 'metadataStates', 'acceptedStates', 'unsupported'].every(name =>
      schema.$defs?.catalogTypeInfo?.required?.includes(name)) ||
    runtime.runtimeOptions?.tfm !== 'net10.0' || runtime.runtimeOptions?.framework?.name !== 'Microsoft.NETCore.App' ||
    runtime.runtimeOptions?.framework?.version !== '10.0.0' ||
    entries.get('cli/nengine.cli.dll').sha256 !== pin.cliSha256 ||
    entries.get('data/3503375.bin').sha256 !== pin.dataSha256 || entries.get('data/3503375.bin').bytes !== pin.dataBytes) {
    throw new Error('Incompatible artifact schema/runtime/provenance')
  }
  return entries.size
}

function verifyEnvironment(root, env) {
  const expected = { DOTNET_ROOT: join(root, 'dotnet'), FITLAB_ENGINE_EXECUTABLE: join(root, 'dotnet/dotnet.exe'),
    FITLAB_ENGINE_DLL: join(root, 'cli/NEngine.Cli.dll'), FITLAB_ENGINE_CWD: root, NENGINE_STATIC: join(root, 'data/3503375.bin') }
  for (const [name, path] of Object.entries(expected)) {
    if (!env[name] || resolve(env[name]).toLowerCase() !== resolve(path).toLowerCase()) throw new Error(`Wrong/missing artifact environment: ${name}`)
  }
}

async function main() {
  const count = await verifyArtifact(lock.root)
  const actualManifest = JSON.parse(await readFile(join(lock.root, 'manifest.json'), 'utf8'))
  if (JSON.stringify(actualManifest) !== JSON.stringify(require('./host-artifact-manifest.json'))) {
    throw new Error('Artifact inventory differs from the separate Git-reviewed complete manifest')
  }
  const evidence = JSON.parse(await readFile(join(lock.root, 'provenance/host-cli-files.json'), 'utf8'))
  if (JSON.stringify(evidence) !== JSON.stringify(require('./host-cli-files.json'))) throw new Error('Wrong staged independent CLI evidence')
  await verifyCliOutput(join(lock.root, 'cli'))
  await verifyConsumerSchemas(lock.root, lock)
  verifyEnvironment(lock.root, process.env)
  const runtime = spawnSync(join(lock.root, 'dotnet/dotnet.exe'), ['--list-runtimes'],
    { cwd: lock.root, env: process.env, encoding: 'utf8', windowsHide: true, timeout: 10000 })
  if (runtime.error || runtime.status !== 0 || !runtime.stdout.includes(`Microsoft.NETCore.App ${lock.dotnetVersion} [`)) {
    throw new Error('Staged .NET runtime cannot run under this account')
  }
  // Revalidate the live protocol/data identity before all mandatory real integration tests.
  const { HostTransport, hostOptions } = require('../desktop/host-transport.cjs')
  const transport = new HostTransport(hostOptions())
  try {
    const info = await transport.request('engine.info')
    if (info.schemaVersion !== lock.schemaVersion || info.engineVersion !== lock.engineVersion ||
      info.dataBuild !== lock.dataBuild || info.dataSourceSha256 !== lock.dataSourceSha256) throw new Error('Incompatible live Host identity')
    const hull = await transport.request('catalog.type', { typeId: 587 })
    const gun = await transport.request('catalog.type', { typeId: 2889 })
    if (!hull.slots || !hull.hardpoints ||
      !['high', 'med', 'low', 'rig', 'sub'].every(rack => Object.hasOwn(hull.slots, rack)) ||
      !Array.isArray(gun.metadataStates) || !Array.isArray(gun.acceptedStates) ||
      !gun.metadataStates.includes('online') || !gun.metadataStates.includes('active') ||
      !gun.metadataStates.every(state => gun.acceptedStates.includes(state))) throw new Error('Incompatible live Host fitting capabilities')
  } finally { transport.dispose() }
  console.log(`Verified ${count} artifact files; ${lock.commit}, ${lock.schemaVersion}, data ${lock.dataBuild}, .NET ${lock.dotnetVersion}.`)
}

module.exports = { verifyArtifact, verifyCliOutput, verifyEnvironment, requiredFiles, schemaEntries,
  verifySchemaFiles, verifyConsumerSchemas, verifyStagingInputs }
if (require.main === module) {
  if (process.argv[2] === '--staging-inputs') {
    if (process.argv.length !== 6) throw new Error('Expected --staging-inputs <source> <reviewed candidate JSON> <independent CLI evidence JSON>')
    Promise.all([readFile(process.argv[4], 'utf8'), readFile(process.argv[5], 'utf8')])
      .then(([pin, evidence]) => verifyStagingInputs(process.argv[3], JSON.parse(pin), JSON.parse(evidence)))
      .then(count => console.log(`Authenticated complete CLI, public data and all ${count} reviewed source schemas.`))
      .catch(error => { console.error(`Host staging verification FAILED: ${error.message}`); process.exitCode = 1 })
  } else {
    const cli = process.argv[2] === '--cli-output'
    if (cli && !(process.argv.length === 4 || process.argv.length === 8 && process.argv[4] === '--commit' && process.argv[6] === '--sdk')) {
      throw new Error('Expected --cli-output <path> [--commit <exact commit> --sdk <version>]')
    }
    const check = cli
      ? verifyCliOutput(process.argv[3], undefined, process.argv.length === 8 ? { commit: process.argv[5], sdk: process.argv[7] } : lock)
        .then(count => console.log(`Authenticated all ${count} CLI output files against independent build evidence.`))
      : main()
    check.catch(error => { console.error(`Host artifact verification FAILED: ${error.message}`); process.exitCode = 1 })
  }
}
