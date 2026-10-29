import { createRequire } from 'node:module'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import reviewedLock from '../../tools/host-artifact-lock.json'
import type { PreflightTiming } from './preflight-timing'
import { usePreflightTiming } from './preflight-test-timing'

type FileIdentity = { path: string; bytes: number; sha256: string }
type Candidate = typeof reviewedLock & { schemaFiles: FileIdentity[] }
type CliEvidence = { format: number; commit: string; sdk: string; buildCommand: string; evidence: string; files: FileIdentity[] }
const require = createRequire(import.meta.url)
const preflight = require('../../tools/verify-host-artifact.cjs') as {
  requiredFiles(pin: typeof reviewedLock): string[]
  verifyStagingInputs(source: string, pin: Candidate, evidence: CliEvidence): Promise<number>
}
const { requiredFiles } = preflight
const timings = usePreflightTiming()
const parent = process.env.FITLAB_PREFLIGHT_FIXTURES ?? 'E:/AO-Scratch-NewFitlab/gui/preflight-fixtures'
mkdirSync(parent, { recursive: true })
const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')
const incompatibleIdentityFields = ['root', 'commit', 'sdk', 'dotnetVersion', 'dotnetArchiveSha512',
  'dataSourceSha256', 'dataSourceBytes', 'dataBuild'] as const

// The identity guard must reject before touching source or CLI evidence. These
// eight controls need fresh independent metadata/path inputs, not populated files.
// The path is deliberately never created; no fixture setup is moved outside a test.
function stagingIdentity() {
  const timing = timings.current()
  return timing.sync('setup.staging-identity', () => {
    const pin: Candidate = { ...structuredClone(reviewedLock), commit: '1'.repeat(40) }
    pin.root = `D:/AI/ar-gui/host-runtimes/newfitlab-${pin.commit}`
    const source = join(parent, 'staging-identity-' + randomUUID())
    const evidence: CliEvidence = { format: 1, commit: pin.commit, sdk: pin.sdk,
      buildCommand: 'SYNTHETIC CONTROL ONLY - NOT EXECUTED', evidence: 'SYNTHETIC CONTROL ONLY', files: [] }
    return { source, pin, evidence,
      verifyStagingInputs: timing.verifier('verifyStagingInputs', preflight.verifyStagingInputs) }
  })
}

// Execute the exact imported verifier body with fail-on-intake dependencies, not
// a reimplemented guard. Each call gets a fresh context/spy; no module/global mock.
// The valid-identity control below proves this harness notices attempted intake.
function denyStagingIntake() {
  const intake = vi.fn((..._arguments: unknown[]): never => { throw new Error('Unexpected staging input intake') })
  const verifyStagingInputs = runInNewContext('(' + preflight.verifyStagingInputs.toString() + ')', {
    lock: structuredClone(reviewedLock), join, readFile: intake, lstat: intake,
    inventory: intake, schemaEntries: intake, hashFile: intake, verifyCliOutput: intake,
  }) as typeof preflight.verifyStagingInputs
  return { verifyStagingInputs, intake }
}

// Deliberately inert source/CLI fixtures, never executable engine artifacts. The official
// public ZIP is intentionally absent: even valid preceding inputs MUST NOT stage successfully.
// Preserve every fresh control, including failures; no cleanup, source checkout or engine run.
function staging() {
  const timing = timings.current()
  return timing.sync('setup.staging', () => buildStaging(timing))
}

function buildStaging(timing: PreflightTiming) {
  const source = timing.operation('mkdtemp', () => mkdtempSync(join(parent, 'staging-inputs-')))
  const pin: Candidate = { ...timing.operation('clone', () => structuredClone(reviewedLock)), commit: '1'.repeat(40), schemaFiles: [] }
  pin.root = `D:/AI/ar-gui/host-runtimes/newfitlab-${pin.commit}`
  const directories = new Set([source])
  const put = (path: string, value: string | object) => {
    const bytes = typeof value === 'string' ? value : timing.operation('serialize', () => JSON.stringify(value))
    const file = join(source, path), directory = dirname(file)
    if (!directories.has(directory)) {
      timing.operation('mkdir', () => mkdirSync(directory, { recursive: true }))
      directories.add(directory)
    }
    timing.operation('write', () => writeFileSync(file, bytes))
    return { path, bytes: Buffer.byteLength(bytes), sha256: timing.operation('hash', () => hash(bytes)) }
  }
  put('global.json', { sdk: { version: pin.sdk } })
  put('data/source-lock.json', { buildNumber: pin.dataBuild, sha256: pin.dataSourceSha256, bytes: pin.dataSourceBytes })
  for (const path of ['fit-eval-v1.schema.json', 'inert-extra-v1.schema.json']) {
    const file = put(`src/NEngine.Host/Fitting/${path}`, { $id: `urn:newfitlab:${path.slice(0, -'.schema.json'.length)}` })
    pin.schemaFiles.push({ ...file, path })
  }
  put('src/NEngine.Host/Fitting/InertContract.cs', '// inert source, never compiled')
  const evidence: CliEvidence = { format: 1, commit: pin.commit, sdk: pin.sdk,
    buildCommand: 'SYNTHETIC CONTROL ONLY - NOT EXECUTED', evidence: 'SYNTHETIC CONTROL ONLY',
    files: requiredFiles(reviewedLock).filter(path => path.startsWith('cli/')).map(path => {
      const file = put('src/NEngine.Cli/bin/Release/net10.0/' + path.slice(4), 'INERT FILE ONLY: ' + path)
      return { ...file, path: path.slice(4) }
    }) }
  pin.cliSha256 = evidence.files.find(file => file.path === 'NEngine.Cli.dll')!.sha256
  const data = put('.cache/static/3503375.bin', 'INERT BINARY CONTROL - NOT ENGINE DATA')
  pin.dataBytes = data.bytes; pin.dataSha256 = data.sha256
  return { source, pin, evidence, put,
    verifyStagingInputs: timing.verifier('verifyStagingInputs', preflight.verifyStagingInputs) }
}

describe('full-schema staging input negative controls (no real artifact or staging)', () => {
  it('authenticates the preceding inert inputs but still fails on the absent official public source', async () => {
    const { source, pin, evidence, verifyStagingInputs } = staging()
    await expect(verifyStagingInputs(source, pin, evidence)).rejects.toThrow(/ENOENT.*eve-online-static-data/)
  })

  it.each(incompatibleIdentityFields)
  ('rejects incompatible candidate identity before source intake: %s', async field => {
    const { source, pin, evidence, verifyStagingInputs } = stagingIdentity()
    const value = typeof pin[field] === 'number' ? 0 : 'incompatible'
    await expect(verifyStagingInputs(source, { ...pin, [field]: value }, evidence)).rejects.toThrow(/Invalid reviewed staging candidate/)
  })

  it.each(incompatibleIdentityFields)('never attempts source/schema/CLI intake for incompatible identity: %s', async field => {
    const { source, pin, evidence } = stagingIdentity()
    const { verifyStagingInputs, intake } = denyStagingIntake()
    const value = typeof pin[field] === 'number' ? 0 : 'incompatible'
    const guardedEvidence = new Proxy(evidence, { get: (_target, key) => intake('evidence', key) })
    await expect(verifyStagingInputs(source, { ...pin, [field]: value }, guardedEvidence)).rejects.toThrow(/Invalid reviewed staging candidate/)
    expect(intake).not.toHaveBeenCalled()
  })

  it('detects attempted source intake when the minimal candidate identity is valid', async () => {
    const { source, pin, evidence } = stagingIdentity()
    const { verifyStagingInputs, intake } = denyStagingIntake()
    await expect(verifyStagingInputs(source, pin, evidence)).rejects.toThrow('Unexpected staging input intake')
    expect(intake).toHaveBeenCalledTimes(1)
    expect(intake).toHaveBeenCalledWith(join(source, 'global.json'), 'utf8')
  })

  it('keeps minimal identity inputs independent without sharing a source path or metadata arrays', () => {
    const first = stagingIdentity(), second = stagingIdentity()
    expect(first.source).not.toBe(second.source)
    first.pin.schemaFiles.push({ path: 'isolated-v1.schema.json', bytes: 1, sha256: hash('x') })
    first.evidence.files.push({ path: 'isolated.dll', bytes: 1, sha256: hash('x') })
    expect(second.pin.schemaFiles).toEqual(reviewedLock.schemaFiles)
    expect(second.evidence.files).toEqual([])
  })

  it.each(['sdk', 'publicSource', 'independentCommand', 'independentEvidence'] as const)
  ('requires exact source/SDK and independent build provenance: %s', async field => {
    const { source, pin, evidence, put, verifyStagingInputs } = staging()
    if (field === 'sdk') put('global.json', { sdk: { version: '9.0.310' } })
    if (field === 'publicSource') put('data/source-lock.json', { buildNumber: pin.dataBuild, sha256: pin.dataSourceSha256, bytes: 1 })
    if (field === 'independentCommand') evidence.buildCommand = ''
    if (field === 'independentEvidence') evidence.evidence = ''
    await expect(verifyStagingInputs(source, pin, evidence)).rejects.toThrow(/Wrong source\/SDK\/independent build provenance/)
  })

  it.each(['unreviewedSource', 'missingSource'] as const)('requires the exact complete source schema set: %s', async field => {
    const { source, pin, evidence, put, verifyStagingInputs } = staging()
    if (field === 'unreviewedSource') put('src/NEngine.Host/Fitting/unreviewed-v1.schema.json', {})
    else pin.schemaFiles.push({ path: 'missing-v1.schema.json', bytes: 1, sha256: hash('x') })
    await expect(verifyStagingInputs(source, pin, evidence)).rejects.toThrow(/Incomplete\/unreviewed source schema inventory/)
  })

  it('rejects changed source schema bytes independently of an otherwise matching CLI inventory', async () => {
    const { source, pin, evidence, put, verifyStagingInputs } = staging()
    put('src/NEngine.Host/Fitting/inert-extra-v1.schema.json', { $id: 'urn:newfitlab:inert-extra-v1', changed: true })
    await expect(verifyStagingInputs(source, pin, evidence)).rejects.toThrow(/Unauthenticated source schema/)
  })

  it('rejects a rehashed schema with the wrong version identity before copying any files', async () => {
    const { source, pin, evidence, put, verifyStagingInputs } = staging()
    const file = put('src/NEngine.Host/Fitting/inert-extra-v1.schema.json', { $id: 'urn:newfitlab:wrong-v1' })
    pin.schemaFiles[1] = { ...file, path: 'inert-extra-v1.schema.json' }
    await expect(verifyStagingInputs(source, pin, evidence)).rejects.toThrow(/Incompatible source schema identity/)
  })

  it.each(['commit', 'sdk', 'bytes', 'dllIdentity'] as const)('requires independent complete CLI evidence matching the candidate: %s', async field => {
    const { source, pin, evidence, put, verifyStagingInputs } = staging()
    if (field === 'commit') evidence.commit = '2'.repeat(40)
    if (field === 'sdk') evidence.sdk = '9.0.310'
    if (field === 'bytes') put('src/NEngine.Cli/bin/Release/net10.0/NEngine.Host.dll', 'different inert bytes')
    if (field === 'dllIdentity') pin.cliSha256 = hash('wrong candidate DLL')
    await expect(verifyStagingInputs(source, pin, evidence)).rejects.toThrow(/Wrong CLI build evidence|Unauthenticated CLI output|Wrong independently reviewed CLI identity/)
  })

  it.each(['binary', 'publicZip'] as const)('rejects unauthenticated public inputs without importing or substituting data: %s', async field => {
    const { source, pin, evidence, put, verifyStagingInputs } = staging()
    if (field === 'binary') put('.cache/static/3503375.bin', 'changed inert binary')
    else put('.cache/sde/eve-online-static-data-3503375-jsonl.zip', 'NOT THE OFFICIAL PUBLIC ZIP')
    await expect(verifyStagingInputs(source, pin, evidence)).rejects.toThrow(/Unauthenticated public data input/)
    // These checks are read-only; retained inert inputs are still byte-for-byte present.
    expect(readFileSync(join(source, field === 'binary' ? '.cache/static/3503375.bin'
      : '.cache/sde/eve-online-static-data-3503375-jsonl.zip'), 'utf8')).toContain(field === 'binary' ? 'changed inert' : 'NOT THE OFFICIAL')
  })
})
