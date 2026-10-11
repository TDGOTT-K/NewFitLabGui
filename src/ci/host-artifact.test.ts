import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import reviewedLock from '../../tools/host-artifact-lock.json'

type Pin = typeof reviewedLock
const require = createRequire(import.meta.url)
const { verifyArtifact, verifyCliOutput, verifyEnvironment, requiredFiles } = require('../../tools/verify-host-artifact.cjs') as {
  verifyArtifact(root: string, pin: Pin): Promise<number>
  verifyCliOutput(root: string, evidence: { format: number; commit: string; sdk: string;
    files: { path: string; bytes: number; sha256: string }[] }): Promise<number>
  verifyEnvironment(root: string, env: Record<string, string>): void
  requiredFiles(pin: Pin): string[]
}
const roots: string[] = []
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })))
const digest = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex')

// These inert file fixtures test the preflight only; they are never executed as an engine/runtime.
function artifact() {
  const root = mkdtempSync(join(tmpdir(), 'newfitlab-artifact-test-')), pin = structuredClone(reviewedLock)
  roots.push(root)
  const put = (path: string, value: unknown) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), typeof value === 'string' ? value : JSON.stringify(value))
  }
  for (const path of requiredFiles(pin)) put(path, 'inert preflight fixture')
  pin.cliSha256 = pin.dataSha256 = digest('inert preflight fixture')
  pin.dataBytes = Buffer.byteLength('inert preflight fixture')
  const provenance = { format: 1, repository: 'https://github.com/TDGOTT-K/NewFitlab', commit: pin.commit,
    schemaVersion: pin.schemaVersion, engineVersion: pin.engineVersion,
    build: { sdk: pin.sdk, cliSha256: pin.cliSha256 },
    dotnet: { version: pin.dotnetVersion, rid: 'win-x64', sha512: pin.dotnetArchiveSha512 },
    data: { build: pin.dataBuild, sourceSha256: pin.dataSourceSha256, sourceBytes: pin.dataSourceBytes,
      sha256: pin.dataSha256, bytes: pin.dataBytes, importerCommit: pin.commit } }
  put('provenance.json', provenance)
  put('provenance/source-lock.json', { buildNumber: pin.dataBuild, sha256: pin.dataSourceSha256, bytes: pin.dataSourceBytes })
  put('provenance/global.json', { sdk: { version: pin.sdk } })
  put('schema/fit-eval-v1.schema.json', { $id: `urn:newfitlab:${pin.schemaVersion}`, $defs: {
    request: { properties: { schemaVersion: { const: pin.schemaVersion } } },
    response: { properties: { schemaVersion: { const: pin.schemaVersion } } },
    catalogTypeInfo: { required: ['slots', 'hardpoints', 'metadataStates', 'acceptedStates', 'unsupported'] } } })
  put('cli/NEngine.Cli.runtimeconfig.json', { runtimeOptions: { tfm: 'net10.0', framework: { name: 'Microsoft.NETCore.App', version: '10.0.0' } } })
  const seal = () => {
    const files = (prefix = ''): { path: string; bytes: number; sha256: string }[] => readdirSync(join(root, prefix), { withFileTypes: true })
      .flatMap(entry => {
        const path = prefix + entry.name
        if (path === 'manifest.json') return []
        if (entry.isDirectory()) return files(path + '/')
        const bytes = readFileSync(join(root, path))
        return [{ path, bytes: bytes.length, sha256: digest(bytes) }]
      })
    const manifest = { format: 1, files: files() }
    put('manifest.json', manifest)
    pin.manifestSha256 = digest(readFileSync(join(root, 'manifest.json')))
    return manifest
  }
  seal()
  return { root, pin, put, seal, provenance }
}

describe('reviewed persistent Host artifact preflight (no engine substitution)', () => {
  it('verifies every file in a complete pinned manifest', async () => {
    const { root, pin } = artifact()
    expect(await verifyArtifact(root, pin)).toBe(requiredFiles(pin).length)
  })
  it('fails for a missing artifact directory', async () => {
    const { root, pin } = artifact()
    await expect(verifyArtifact(join(root, 'absent'), pin)).rejects.toThrow(/ENOENT/)
  })
  it('fails for a missing manifest', async () => {
    const { root, pin } = artifact()
    rmSync(join(root, 'manifest.json'))
    await expect(verifyArtifact(root, pin)).rejects.toThrow(/ENOENT/)
  })
  it.each(['cli/NEngine.Cli.dll', 'cli/runtimes/win-x64/native/ClearScriptV8.win-x64.dll',
    'dotnet/shared/Microsoft.NETCore.App/10.0.12/coreclr.dll'])('rejects incomplete output even with a rehashed manifest: %s', async path => {
    const { root, pin, seal } = artifact()
    rmSync(join(root, path)); seal()
    await expect(verifyArtifact(root, pin)).rejects.toThrow(/Incomplete artifact/)
  })
  it.each(['cli/NEngine.Cli.dll', 'data/3503375.bin', 'dotnet/dotnet.exe', 'provenance.json',
    'schema/fit-eval-v1.schema.json'])('fails for changed artifact bytes: %s', async path => {
    const { root, pin, put } = artifact()
    put(path, 'tampered')
    await expect(verifyArtifact(root, pin)).rejects.toThrow(/Hash-invalid artifact/)
  })
  it('rejects replacing both a file and its manifest without Git review', async () => {
    const { root, pin, put, seal } = artifact(), reviewed = pin.manifestSha256
    put('cli/NEngine.Cli.dll', 'replacement'); seal(); pin.manifestSha256 = reviewed
    await expect(verifyArtifact(root, pin)).rejects.toThrow(/Unreviewed\/hash-invalid artifact manifest/)
  })
  it('fails for an incompatible runtime even if its manifest is valid', async () => {
    const { root, pin, put, seal } = artifact()
    put('cli/NEngine.Cli.runtimeconfig.json', { runtimeOptions: { tfm: 'net9.0', framework: { name: 'Microsoft.NETCore.App', version: '9.0.0' } } })
    seal()
    await expect(verifyArtifact(root, pin)).rejects.toThrow(/Incompatible artifact/)
  })
  it('fails for wrong commit provenance even if its manifest is valid', async () => {
    const { root, pin, put, seal, provenance } = artifact()
    put('provenance.json', { ...provenance, commit: 'not-the-reviewed-commit' }); seal()
    await expect(verifyArtifact(root, pin)).rejects.toThrow(/Incompatible artifact/)
  })
  it('fails for an incompatible schema even if its manifest is valid', async () => {
    const { root, pin, put, seal } = artifact()
    put('schema/fit-eval-v1.schema.json', { $id: 'urn:newfitlab:fit-eval-v2' }); seal()
    await expect(verifyArtifact(root, pin)).rejects.toThrow(/Incompatible artifact/)
  })
  it('rejects directory links/junctions instead of following them', async () => {
    const { root, pin } = artifact()
    symlinkSync(join(root, 'cli'), join(root, 'linked-cli'), process.platform === 'win32' ? 'junction' : 'dir')
    await expect(verifyArtifact(root, pin)).rejects.toThrow(/Linked artifact file/)
    await expect(verifyArtifact(join(root, 'linked-cli'), pin)).rejects.toThrow(/Linked\/invalid artifact directory/)
  })
  it.each(['slots', 'hardpoints', 'metadataStates', 'acceptedStates', 'unsupported'])('rejects an old fitting capability schema missing %s even with a valid manifest', async field => {
    const { root, pin, put, seal } = artifact()
    const schema = JSON.parse(readFileSync(join(root, 'schema/fit-eval-v1.schema.json'), 'utf8'))
    schema.$defs.catalogTypeInfo.required = schema.$defs.catalogTypeInfo.required.filter((name: string) => name !== field)
    put('schema/fit-eval-v1.schema.json', schema); seal()
    await expect(verifyArtifact(root, pin)).rejects.toThrow(/Incompatible artifact/)
  })
  it('rejects unmanifested files', async () => {
    const { root, pin, put } = artifact()
    put('dotnet/extra.dll', 'unexpected')
    await expect(verifyArtifact(root, pin)).rejects.toThrow(/unmanifested/)
  })
  it.each(['../escape.dll', 'cli/../escape.dll', 'D:/outside.dll', 'cli\\escape.dll', './escape.dll'])('rejects unsafe manifest paths: %s', async path => {
    const { root, pin, put, seal } = artifact(), manifest = seal()
    manifest.files[0]!.path = path
    put('manifest.json', manifest); pin.manifestSha256 = digest(readFileSync(join(root, 'manifest.json')))
    await expect(verifyArtifact(root, pin)).rejects.toThrow(/Unsafe\/duplicate/)
  })
  it('rejects case-insensitive duplicate paths', async () => {
    const { root, pin, put, seal } = artifact(), manifest = seal()
    manifest.files.push({ ...manifest.files[0]!, path: manifest.files[0]!.path.toUpperCase() })
    put('manifest.json', manifest); pin.manifestSha256 = digest(readFileSync(join(root, 'manifest.json')))
    await expect(verifyArtifact(root, pin)).rejects.toThrow(/Unsafe\/duplicate/)
  })
  it('requires all five step-scoped paths to point at the reviewed artifact', () => {
    const { root } = artifact()
    const env = { DOTNET_ROOT: join(root, 'dotnet'), FITLAB_ENGINE_EXECUTABLE: join(root, 'dotnet/dotnet.exe'),
      FITLAB_ENGINE_DLL: join(root, 'cli/NEngine.Cli.dll'), FITLAB_ENGINE_CWD: root, NENGINE_STATIC: join(root, 'data/3503375.bin') }
    expect(() => verifyEnvironment(root, env)).not.toThrow()
    for (const key of Object.keys(env)) {
      expect(() => verifyEnvironment(root, { ...env, [key]: '' })).toThrow(/Wrong\/missing artifact environment/)
      expect(() => verifyEnvironment(root, { ...env, [key]: join(root, 'other') })).toThrow(/Wrong\/missing artifact environment/)
    }
  })
  it.each(['NEngine.Host.dll', 'runtimes/win-x64/native/ClearScriptV8.win-x64.dll'])('authenticates ignored CLI dependencies before staging: %s', async path => {
    const { root, pin, put, seal } = artifact()
    const evidence = { format: 1, commit: pin.commit, sdk: pin.sdk,
      files: seal().files.filter(file => file.path.startsWith('cli/')).map(file => ({ ...file, path: file.path.slice(4) })) }
    expect(await verifyCliOutput(join(root, 'cli'), evidence)).toBe(evidence.files.length)
    put('cli/' + path, readFileSync(join(root, 'cli', path), 'utf8').replace(/^./, 'X'))
    await expect(verifyCliOutput(join(root, 'cli'), evidence)).rejects.toThrow(/Unauthenticated CLI output/)
  })
  it('rejects extra CLI files before staging', async () => {
    const { root, pin, put, seal } = artifact()
    const evidence = { format: 1, commit: pin.commit, sdk: pin.sdk,
      files: seal().files.filter(file => file.path.startsWith('cli/')).map(file => ({ ...file, path: file.path.slice(4) })) }
    put('cli/unreviewed.dll', 'extra ignored dependency')
    await expect(verifyCliOutput(join(root, 'cli'), evidence)).rejects.toThrow(/Incomplete\/unreviewed CLI output/)
  })
  it('rejects missing CLI output and wrong independent build identity before staging', async () => {
    const { root, pin, seal } = artifact()
    const evidence = { format: 1, commit: pin.commit, sdk: pin.sdk,
      files: seal().files.filter(file => file.path.startsWith('cli/')).map(file => ({ ...file, path: file.path.slice(4) })) }
    await expect(verifyCliOutput(join(root, 'cli'), { ...evidence, commit: 'not-exact' })).rejects.toThrow(/Wrong CLI build evidence/)
    await expect(verifyCliOutput(join(root, 'cli'), { ...evidence, sdk: '9.0.310' })).rejects.toThrow(/Wrong CLI build evidence/)
    rmSync(join(root, 'cli/NEngine.Host.dll'))
    await expect(verifyCliOutput(join(root, 'cli'), evidence)).rejects.toThrow(/Incomplete\/unreviewed CLI output/)
  })
  it('rejects reused public binary provenance even with a valid manifest', async () => {
    const { root, pin, put, seal, provenance } = artifact()
    put('provenance.json', { ...provenance, data: { ...provenance.data, importerCommit: '2469ce99' } }); seal()
    await expect(verifyArtifact(root, pin)).rejects.toThrow(/Incompatible artifact/)
  })
})
