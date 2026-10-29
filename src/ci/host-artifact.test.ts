import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { lstatSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, readlinkSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import reviewedLock from '../../tools/host-artifact-lock.json'
import type { PreflightTiming } from './preflight-timing'
import { usePreflightTiming } from './preflight-test-timing'

type SchemaFile = { path: string; bytes: number; sha256: string }
type Pin = Omit<typeof reviewedLock, 'schemaFiles'> & { schemaFiles?: SchemaFile[] }
const require = createRequire(import.meta.url)
const preflight = require('../../tools/verify-host-artifact.cjs') as {
  verifyArtifact(root: string, pin: Pin): Promise<number>
  verifyCliOutput(root: string, evidence: { format: number; commit: string; sdk: string;
    files: { path: string; bytes: number; sha256: string }[] }): Promise<number>
  verifyEnvironment(root: string, env: Record<string, string>): void
  requiredFiles(pin: Pin): string[]
  schemaEntries(pin: Pin): SchemaFile[]
  verifySchemaFiles(root: string, pin: Pin): Promise<number>
  verifyConsumerSchemas(root: string, pin: Pin): Promise<void>
}
const { verifyEnvironment, requiredFiles, schemaEntries } = preflight
const timings = usePreflightTiming()
// Retain fresh isolated controls as evidence. Only an invocation's own freshly
// created link is unlinked in finally; its target, evidence and real artifacts remain untouched.
const fixtureParent = process.env.FITLAB_PREFLIGHT_FIXTURES ?? 'E:/AO-Scratch-NewFitlab/gui/preflight-fixtures'
mkdirSync(fixtureParent, { recursive: true })
const digest = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex')

// These inert file fixtures test the preflight only; they are never executed as an engine/runtime.
function artifact(omit: string[] = []) {
  const timing = timings.current()
  return timing.sync('setup.artifact', () => buildArtifact(omit, timing))
}

function buildArtifact(omit: string[], timing: PreflightTiming) {
  const root = timing.operation('mkdtemp', () => mkdtempSync(join(fixtureParent, 'artifact-')))
  const pin: Pin = timing.operation('clone', () => structuredClone(reviewedLock))
  const directories = new Set([root])
  const put = (path: string, value: unknown) => {
    if (omit.includes(path)) return
    const file = join(root, path), directory = dirname(file)
    if (!directories.has(directory)) {
      timing.operation('mkdir', () => mkdirSync(directory, { recursive: true }))
      directories.add(directory)
    }
    const bytes = typeof value === 'string' ? value : timing.operation('serialize', () => JSON.stringify(value))
    timing.operation('write', () => writeFileSync(file, bytes))
  }
  // Write each file's final initial bytes once, in the same required-file order.
  // This map is setup-only: later negative-control put calls still write immediately.
  const initial = new Map<string, unknown>(requiredFiles(pin).map(path => [path, 'inert preflight fixture']))
  for (const file of pin.schemaFiles ?? []) initial.set('schema/' + file.path,
    { $id: `urn:newfitlab:${file.path.slice(0, -'.schema.json'.length)}` })
  pin.cliSha256 = pin.dataSha256 = digest('inert preflight fixture')
  pin.dataBytes = Buffer.byteLength('inert preflight fixture')
  const provenance = { format: 1, repository: 'https://github.com/TDGOTT-K/NewFitlab', commit: pin.commit,
    schemaVersion: pin.schemaVersion, engineVersion: pin.engineVersion,
    build: { sdk: pin.sdk, cliSha256: pin.cliSha256 },
    dotnet: { version: pin.dotnetVersion, rid: 'win-x64', sha512: pin.dotnetArchiveSha512 },
    data: { build: pin.dataBuild, sourceSha256: pin.dataSourceSha256, sourceBytes: pin.dataSourceBytes,
      sha256: pin.dataSha256, bytes: pin.dataBytes, importerCommit: pin.commit } }
  initial.set('provenance.json', provenance)
  initial.set('provenance/source-lock.json', { buildNumber: pin.dataBuild, sha256: pin.dataSourceSha256, bytes: pin.dataSourceBytes })
  initial.set('provenance/global.json', { sdk: { version: pin.sdk } })
  initial.set('schema/fit-eval-v1.schema.json', { $id: `urn:newfitlab:${pin.schemaVersion}`, $defs: {
    request: { properties: { schemaVersion: { const: pin.schemaVersion } } },
    response: { properties: { schemaVersion: { const: pin.schemaVersion } } },
    catalogTypeInfo: { required: ['slots', 'hardpoints', 'metadataStates', 'acceptedStates', 'unsupported'] } } })
  initial.set('cli/NEngine.Cli.runtimeconfig.json', { runtimeOptions: { tfm: 'net10.0', framework: { name: 'Microsoft.NETCore.App', version: '10.0.0' } } })
  for (const [path, value] of initial) put(path, value)
  // Bind the synthetic pin to its own inert schema bytes, never to real candidate hashes.
  const reviewFixtureSchemas = () => {
    if (pin.schemaFiles) pin.schemaFiles = pin.schemaFiles.map(file => {
      const bytes = timing.operation('schema-read', () => readFileSync(join(root, 'schema', file.path)))
      return { path: file.path, bytes: bytes.length, sha256: timing.operation('schema-hash', () => digest(bytes)) }
    })
  }
  reviewFixtureSchemas()
  const seal = () => timing.sync('seal.manifest', () => {
    const files = (prefix = ''): { path: string; bytes: number; sha256: string }[] => timing.operation('seal-list',
      () => readdirSync(join(root, prefix), { withFileTypes: true }))
      .flatMap(entry => {
        const path = prefix + entry.name
        if (path === 'manifest.json') return []
        if (entry.isDirectory()) return files(path + '/')
        const bytes = timing.operation('seal-read', () => readFileSync(join(root, path)))
        return [{ path, bytes: bytes.length, sha256: timing.operation('seal-hash', () => digest(bytes)) }]
      })
    const manifest = { format: 1, files: files() }
    put('manifest.json', manifest)
    pin.manifestSha256 = timing.operation('seal-hash', () => digest(JSON.stringify(manifest)))
    return manifest
  })
  seal()
  // This closure owns only the link under the mkdtemp root allocated above. It
  // cannot accept an old fixture path, and a pre-existing link makes creation fail.
  async function withOwnedCliLink(operation: (link: string) => Promise<void>) {
    const link = join(root, 'linked-cli')
    symlinkSync(join(root, 'cli'), link, process.platform === 'win32' ? 'junction' : 'dir')
    const owned = lstatSync(link), destination = readlinkSync(link)
    const event = { path: link, run: process.env.GITHUB_RUN_ID ?? null, job: process.env.GITHUB_JOB ?? null }
    console.info('Owned preflight link created', JSON.stringify(event))
    try {
      await operation(link)
    } finally {
      // lstat/readlink do not traverse the link. Refuse a replacement rather than
      // deleting anything whose identity this invocation did not just create.
      const current = lstatSync(link)
      if (!current.isSymbolicLink() || current.dev !== owned.dev || current.ino !== owned.ino ||
        current.birthtimeMs !== owned.birthtimeMs || readlinkSync(link) !== destination) {
        throw new Error(`Refusing to unlink replaced preflight link: ${link}`)
      }
      unlinkSync(link) // Unlink this entry only; never recursively remove its target/root.
      expect(() => lstatSync(link)).toThrow(/ENOENT/)
      console.info('Owned preflight link absent after teardown', JSON.stringify(event))
    }
  }
  return { root, pin, put, seal, provenance, reviewFixtureSchemas, withOwnedCliLink,
    verifyArtifact: timing.verifier('verifyArtifact', preflight.verifyArtifact),
    verifyCliOutput: timing.verifier('verifyCliOutput', preflight.verifyCliOutput),
    verifySchemaFiles: timing.verifier('verifySchemaFiles', preflight.verifySchemaFiles),
    verifyConsumerSchemas: timing.verifier('verifyConsumerSchemas', preflight.verifyConsumerSchemas) }
}

describe('reviewed persistent Host artifact preflight (no engine substitution)', () => {
  it('verifies every file in a complete pinned manifest', async () => {
    const { root, pin, verifyArtifact } = artifact()
    expect(await verifyArtifact(root, pin)).toBe(requiredFiles(pin).length)
  })
  it('fails for a missing artifact directory', async () => {
    const { root, pin, verifyArtifact } = artifact()
    await expect(verifyArtifact(join(root, 'absent'), pin)).rejects.toThrow(/ENOENT/)
  })
  it('fails for a missing manifest', async () => {
    const { root, pin, verifyArtifact } = artifact(['manifest.json'])
    await expect(verifyArtifact(root, pin)).rejects.toThrow(/ENOENT/)
  })
  it.each(['cli/NEngine.Cli.dll', 'cli/runtimes/win-x64/native/ClearScriptV8.win-x64.dll',
    'dotnet/shared/Microsoft.NETCore.App/10.0.12/coreclr.dll'])('rejects incomplete output even with a rehashed manifest: %s', async path => {
    const { root, pin, verifyArtifact } = artifact([path])
    await expect(verifyArtifact(root, pin)).rejects.toThrow(/Incomplete artifact/)
  })
  it.each(['cli/NEngine.Cli.dll', 'data/3503375.bin', 'dotnet/dotnet.exe', 'provenance.json',
    'schema/fit-eval-v1.schema.json'])('fails for changed artifact bytes: %s', async path => {
    const { root, pin, put, verifyArtifact } = artifact()
    put(path, 'tampered')
    await expect(verifyArtifact(root, pin)).rejects.toThrow(/Hash-invalid artifact/)
  })
  it('rejects replacing both a file and its manifest without Git review', async () => {
    const { root, pin, put, seal, verifyArtifact } = artifact(), reviewed = pin.manifestSha256
    put('cli/NEngine.Cli.dll', 'replacement'); seal(); pin.manifestSha256 = reviewed
    await expect(verifyArtifact(root, pin)).rejects.toThrow(/Unreviewed\/hash-invalid artifact manifest/)
  })
  it('fails for an incompatible runtime even if its manifest is valid', async () => {
    const { root, pin, put, seal, verifyArtifact } = artifact()
    put('cli/NEngine.Cli.runtimeconfig.json', { runtimeOptions: { tfm: 'net9.0', framework: { name: 'Microsoft.NETCore.App', version: '9.0.0' } } })
    seal()
    await expect(verifyArtifact(root, pin)).rejects.toThrow(/Incompatible artifact/)
  })
  it('fails for wrong commit provenance even if its manifest is valid', async () => {
    const { root, pin, put, seal, provenance, verifyArtifact } = artifact()
    put('provenance.json', { ...provenance, commit: 'not-the-reviewed-commit' }); seal()
    await expect(verifyArtifact(root, pin)).rejects.toThrow(/Incompatible artifact/)
  })
  it('fails for an incompatible schema even if its manifest is valid', async () => {
    const { root, pin, put, seal, reviewFixtureSchemas, verifyArtifact } = artifact()
    put('schema/fit-eval-v1.schema.json', { $id: 'urn:newfitlab:fit-eval-v2' }); reviewFixtureSchemas(); seal()
    await expect(verifyArtifact(root, pin)).rejects.toThrow(/Incompatible schema identity/)
  })
  it('rejects directory links/junctions instead of following them', async () => {
    const { root, pin, withOwnedCliLink, verifyArtifact } = artifact()
    await withOwnedCliLink(async link => {
      await expect(verifyArtifact(root, pin)).rejects.toThrow(/Linked artifact file/)
      await expect(verifyArtifact(link, pin)).rejects.toThrow(/Linked\/invalid artifact directory/)
    })
    expect(readFileSync(join(root, 'cli/NEngine.Cli.dll'), 'utf8')).toBe('inert preflight fixture')
    expect(await verifyArtifact(root, pin)).toBe(requiredFiles(pin).length)
  })
  it('retires its own link on a rejected test body without removing target or diagnostic evidence', async () => {
    const { root, pin, withOwnedCliLink, verifyArtifact } = artifact()
    const manifest = readFileSync(join(root, 'manifest.json'))
    await expect(withOwnedCliLink(async () => {
      throw new Error('Isolated fixture assertion-failure control')
    })).rejects.toThrow('Isolated fixture assertion-failure control')
    expect(() => lstatSync(join(root, 'linked-cli'))).toThrow(/ENOENT/)
    expect(readFileSync(join(root, 'manifest.json'))).toEqual(manifest)
    expect(readFileSync(join(root, 'cli/NEngine.Cli.dll'), 'utf8')).toBe('inert preflight fixture')
    expect(await verifyArtifact(root, pin)).toBe(requiredFiles(pin).length)
  })
  it.each(['slots', 'hardpoints', 'metadataStates', 'acceptedStates', 'unsupported'])('rejects an old fitting capability schema missing %s even with a valid manifest', async field => {
    const { root, pin, put, seal, reviewFixtureSchemas, verifyArtifact } = artifact()
    const schema = JSON.parse(readFileSync(join(root, 'schema/fit-eval-v1.schema.json'), 'utf8'))
    schema.$defs.catalogTypeInfo.required = schema.$defs.catalogTypeInfo.required.filter((name: string) => name !== field)
    put('schema/fit-eval-v1.schema.json', schema); reviewFixtureSchemas(); seal()
    await expect(verifyArtifact(root, pin)).rejects.toThrow(/Incompatible artifact/)
  })
  it('rejects unmanifested files', async () => {
    const { root, pin, put, verifyArtifact } = artifact()
    put('dotnet/extra.dll', 'unexpected')
    await expect(verifyArtifact(root, pin)).rejects.toThrow(/unmanifested/)
  })
  it.each(['../escape.dll', 'cli/../escape.dll', 'D:/outside.dll', 'cli\\escape.dll', './escape.dll'])('rejects unsafe manifest paths: %s', async path => {
    const { root, pin, put, seal, verifyArtifact } = artifact(), manifest = seal()
    manifest.files[0]!.path = path
    put('manifest.json', manifest); pin.manifestSha256 = digest(readFileSync(join(root, 'manifest.json')))
    await expect(verifyArtifact(root, pin)).rejects.toThrow(/Unsafe\/duplicate/)
  })
  it('rejects case-insensitive duplicate paths', async () => {
    const { root, pin, put, seal, verifyArtifact } = artifact(), manifest = seal()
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
    const { root, pin, put, seal, verifyCliOutput } = artifact()
    const evidence = { format: 1, commit: pin.commit, sdk: pin.sdk,
      files: seal().files.filter(file => file.path.startsWith('cli/')).map(file => ({ ...file, path: file.path.slice(4) })) }
    expect(await verifyCliOutput(join(root, 'cli'), evidence)).toBe(evidence.files.length)
    put('cli/' + path, readFileSync(join(root, 'cli', path), 'utf8').replace(/^./, 'X'))
    await expect(verifyCliOutput(join(root, 'cli'), evidence)).rejects.toThrow(/Unauthenticated CLI output/)
  })
  it('rejects extra CLI files before staging', async () => {
    const { root, pin, put, seal, verifyCliOutput } = artifact()
    const evidence = { format: 1, commit: pin.commit, sdk: pin.sdk,
      files: seal().files.filter(file => file.path.startsWith('cli/')).map(file => ({ ...file, path: file.path.slice(4) })) }
    put('cli/unreviewed.dll', 'extra ignored dependency')
    await expect(verifyCliOutput(join(root, 'cli'), evidence)).rejects.toThrow(/Incomplete\/unreviewed CLI output/)
  })
  it('rejects missing CLI output and wrong independent build identity before staging', async () => {
    const { root, pin, seal, verifyCliOutput } = artifact(['cli/NEngine.Host.dll'])
    const evidence = { format: 1, commit: pin.commit, sdk: pin.sdk,
      files: [...seal().files.filter(file => file.path.startsWith('cli/')).map(file => ({ ...file, path: file.path.slice(4) })),
        { path: 'NEngine.Host.dll', bytes: 0, sha256: digest('') }] }
    await expect(verifyCliOutput(join(root, 'cli'), { ...evidence, commit: 'not-exact' })).rejects.toThrow(/Wrong CLI build evidence/)
    await expect(verifyCliOutput(join(root, 'cli'), { ...evidence, sdk: '9.0.310' })).rejects.toThrow(/Wrong CLI build evidence/)
    await expect(verifyCliOutput(join(root, 'cli'), evidence)).rejects.toThrow(/Incomplete\/unreviewed CLI output/)
  })
  it('rejects reused public binary provenance even with a valid manifest', async () => {
    const { root, pin, put, seal, provenance, verifyArtifact } = artifact()
    put('provenance.json', { ...provenance, data: { ...provenance.data, importerCommit: '2469ce99' } }); seal()
    await expect(verifyArtifact(root, pin)).rejects.toThrow(/Incompatible artifact/)
  })
  it('requires a full schema inventory on every new commit, with no unsafe/duplicate entries', () => {
    const { schemaFiles: _reviewedSchemas, ...identity } = reviewedLock
    const pin = { ...identity, commit: '1'.repeat(40) }
    expect(() => requiredFiles(pin)).toThrow(/Missing reviewed full schema inventory/)
    const file = { path: 'fit-eval-v1.schema.json', bytes: 1, sha256: 'a'.repeat(64) }
    expect(schemaEntries({ ...pin, schemaFiles: [file] })).toEqual([file])
    for (const schemaFiles of [[], [{ ...file, path: '../escape.schema.json' }], [file, file],
      [{ ...file, bytes: -1 }], [{ ...file, sha256: 'not-reviewed' }], [{ ...file, path: 'extra-v1.schema.json' }]]) {
      expect(() => schemaEntries({ ...pin, schemaFiles })).toThrow()
    }
  })
  it('checks the exact complete schema set independently from a rehashed artifact manifest', async () => {
    const { root, pin, put, verifySchemaFiles } = artifact()
    pin.commit = '1'.repeat(40)
    const initial = pin.schemaFiles!.length
    expect(await verifySchemaFiles(join(root, 'schema'), pin)).toBe(initial)
    put('schema/extra-v1.schema.json', { $id: 'urn:newfitlab:extra-v1' })
    await expect(verifySchemaFiles(join(root, 'schema'), pin)).rejects.toThrow(/full schema inventory/)
    const extra = readFileSync(join(root, 'schema/extra-v1.schema.json'))
    pin.schemaFiles!.push({ path: 'extra-v1.schema.json', bytes: extra.length, sha256: digest(extra) })
    expect(await verifySchemaFiles(join(root, 'schema'), pin)).toBe(initial + 1)
    put('schema/extra-v1.schema.json', { $id: 'urn:newfitlab:wrong-v1' })
    await expect(verifySchemaFiles(join(root, 'schema'), pin)).rejects.toThrow(/Unauthenticated schema/)
    const wrong = readFileSync(join(root, 'schema/extra-v1.schema.json'))
    pin.schemaFiles![initial] = { path: 'extra-v1.schema.json', bytes: wrong.length, sha256: digest(wrong) }
    await expect(verifySchemaFiles(join(root, 'schema'), pin)).rejects.toThrow(/Incompatible schema identity/)
    pin.schemaFiles!.push({ path: 'missing-v1.schema.json', bytes: 1, sha256: digest('x') })
    await expect(verifySchemaFiles(join(root, 'schema'), pin)).rejects.toThrow(/full schema inventory/)
  })
  it('blocks a new runtime until all GUI-consumed contracts match actual candidate schema bytes', async () => {
    const { root, pin, put, verifyConsumerSchemas } = artifact()
    pin.commit = '1'.repeat(40)
    pin.schemaFiles = readdirSync('src/lib/engine/contracts').map(path => {
      const bytes = readFileSync(join('src/lib/engine/contracts', path))
      put('schema/' + path, bytes.toString('utf8'))
      return { path, bytes: bytes.length, sha256: digest(bytes) }
    })
    await expect(verifyConsumerSchemas(root, pin)).resolves.toBeUndefined()
    pin.schemaFiles[0]!.sha256 = digest('new unreviewed DTO')
    await expect(verifyConsumerSchemas(root, pin)).rejects.toThrow(/not rebound to candidate schema/)
  })
})
