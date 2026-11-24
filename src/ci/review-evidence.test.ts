import { createRequire } from 'node:module'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync, symlinkSync, readdirSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib'
import { runInNewContext } from 'node:vm'
import { spawnSync } from 'node:child_process'
import { afterEach, describe, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
type Manifest = { format: number; group: string; head: string; tarBytes: number;
  inventory: { count: number; bytes: number; directories: Record<string, { count: number; bytes: number }> };
  archive: { name: string; bytes: number; sha256: string }; entries: { path: string; bytes: number; sha256: string }[] }
type SetOptions = { sourceRoot?: string; expectedEntries?: Manifest['entries']; group?: string; head?: string; registry?: Registry }
const { packGroup, packGroupArchives, verifyArchiveSet, verifyGroup, verifyEvidence, restoreEvidence, restoreGroup, validateDeclaredEntries, ARCHIVE_BUDGETS, ARCHIVE_CAP, PACK_BUDGET_MS } = require('../../tools/review-evidence.cjs') as {
  packGroup(root: string, output: string, group: string, head: string, options?: { registry?: Registry }): Manifest | Manifest[]
  packGroupArchives(root: string, output: string, group: string, head: string, options?: { registry?: Registry }): Manifest[]
  verifyArchiveSet(archives: { archiveFile: string; manifestFile: string }[], options?: SetOptions): { manifests: Manifest[]; entries: Manifest['entries'] }
  verifyGroup(directory: string, group: string, options?: SetOptions): { manifests: Manifest[]; entries: Manifest['entries'] }
  verifyEvidence(archive: string, manifest: string, options?: { sourceRoot?: string; head?: string }): { manifest: Manifest }
  restoreEvidence(archive: string, manifest: string, destination: string, head?: string): Manifest
  restoreGroup(directory: string, group: string, destination: string, options?: SetOptions): void
  validateDeclaredEntries(entries: { path: string }[], group: string, registry: Registry): { path: string }[]
  ARCHIVE_BUDGETS: Record<string, number>
  ARCHIVE_CAP: number
  PACK_BUDGET_MS: number
}
type Registry = Record<string, (string | { paths?: string[]; pattern?: RegExp; required?: (string | RegExp)[] })[]>
const roots: string[] = [], head = '1'.repeat(40)
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const testPaths = ['keyed-settings-example/settings-first.png', 'keyed-settings-example/settings-duplicate.png']
const testRegistry: Registry = { settings: [{ paths: testPaths }] }
const { DECLARED_EVIDENCE } = require('../../tools/review-evidence-registry.cjs') as { DECLARED_EVIDENCE: Registry }
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })))
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'newfitlab-evidence-test-')); roots.push(root)
  const source = join(root, 'test-results'), output = join(root, 'bundles')
  mkdirSync(source); mkdirSync(output)
  const dir = 'keyed-settings-example', original = Buffer.from('inert PNG transport fixture\0\xff')
  mkdirSync(join(source, dir))
  for (const name of ['settings-first.png', 'settings-duplicate.png']) writeFileSync(join(source, dir, name), original)
  mkdirSync(join(source, dir, 'attachments'))
  writeFileSync(join(source, dir, 'attachments', 'copy.png'), original)
  writeFileSync(join(source, dir, 'unrouted.png'), original)
  const manifest = packGroup(source, output, 'settings', head, { registry: testRegistry }) as Manifest
  const archive = join(output, 'settings', 'settings.tar.br'), file = join(output, 'settings', 'settings.manifest.json')
  const rewrite = () => writeFileSync(file, JSON.stringify(manifest))
  const tarChange = (change: (tar: Buffer) => Buffer) => {
    const archiveBytes = brotliCompressSync(change(brotliDecompressSync(readFileSync(archive))))
    writeFileSync(archive, archiveBytes)
    manifest.archive.bytes = archiveBytes.length; manifest.archive.sha256 = hash(archiveBytes); rewrite()
  }
  return { root, source, output, dir, original, manifest, archive, file, rewrite, tarChange }
}

function transportBoundary(compressedBytes: number) {
  // Evaluate the unchanged production source in an isolated VM. Only compression
  // output size is stubbed: no giant/random PNGs or production test hooks.
  const compress = vi.fn((_tar: Buffer, options: unknown) => {
    expect(options).toEqual({ params: {
      [constants.BROTLI_PARAM_QUALITY]: 4, [constants.BROTLI_PARAM_LGWIN]: 24,
    } })
    return Buffer.alloc(compressedBytes)
  })
  const toolRequire = createRequire(new URL('../../tools/review-evidence.cjs', import.meta.url))
  const source = readFileSync(new URL('../../tools/review-evidence.cjs', import.meta.url), 'utf8')
  const isolated = runInNewContext(source + '\n({ buildArchive, validateManifest, packGroupArchives })', {
    Buffer, module: { exports: {} },
    require: (name: string) => name === 'node:zlib'
      ? { ...toolRequire(name), brotliCompressSync: compress } : toolRequire(name),
  }) as {
    buildArchive(root: string, group: string, head: string, entries: Manifest['entries'], name: string): { manifest: Manifest }
    validateManifest(manifest: Manifest, head: string): void
    packGroupArchives: typeof packGroupArchives
  }
  return { ...isolated, compress }
}
describe('lossless screenshot review evidence transport', () => {
  describe('complete loadout synthetic matrix and actual Host declarations', () => {
    const synthetic = ['zh-CN', 'zh-TW', 'en', 'ja', 'de', 'ru', 'fr'].flatMap(locale =>
      ['dark', 'light'].flatMap(theme => ['saved', 'failure'].map(state => ({
        path: `host-catalog-localization/loadout-${locale}-${theme}-${state}.png`,
      }))))
    const actual = ['plan', 'applied', 'reopened'].map(state => ({
      path: `host-catalog-localization/loadout-real-${state}.png`,
    }))
    const analysis = ['untrained', 'partial'].map(state => ({
      path: `host-catalog-localization/plan-analysis-${state}.png`,
    }))
    const shots = [...synthetic, ...actual, ...analysis]
    const declarations = DECLARED_EVIDENCE.host!.filter(declaration => typeof declaration === 'object'
      && (declaration.pattern?.test(synthetic[0]!.path)
        || declaration.paths?.includes(actual[0]!.path)
        || declaration.paths?.includes(analysis[0]!.path)))
    const registry: Registry = { host: declarations }
    it('accepts all 33 required paths', () => {
      expect(declarations).toHaveLength(3)
      expect(synthetic).toHaveLength(28); expect(actual).toHaveLength(3); expect(analysis).toHaveLength(2)
      expect(validateDeclaredEntries(shots, 'host', registry)).toEqual(shots)
      const required = declarations.flatMap(declaration => typeof declaration === 'object'
        ? [...(declaration.required ?? []), ...(declaration.paths ?? [])] : [declaration])
      expect(required).toHaveLength(33)
      for (const requirement of required) {
        expect(shots.filter(shot => typeof requirement === 'string'
          ? shot.path === requirement : requirement.test(shot.path))).toHaveLength(1)
      }
    })
    it.each(shots)('rejects missing $path', missing => {
      expect(() => validateDeclaredEntries(shots.filter(shot => shot !== missing), 'host', registry))
        .toThrow(/Missing declared host screenshot/)
    })
    it.each([
      'host-catalog-localization/loadout-es-dark-saved.png',
      'host-catalog-localization/loadout-en-unknown-saved.png',
      'host-catalog-localization/loadout-en-dark-success.png',
      'host-catalog-localization/loadout-en-dark-saved-0.png',
      'host-catalog-localization/loadout-real-saved.png',
      'host-catalog-localization/loadout-real-applied-extra.png',
      'host-catalog-localization/loadout-en-dark-plan.png',
      'host-catalog-localization/plan-analysis-partial-extra.png',
      'other/loadout-real-plan.png',
    ])('rejects unknown loadout path %s', path => {
      expect(() => validateDeclaredEntries([...shots, { path }], 'host', registry))
        .toThrow(/Undeclared host screenshot/)
    })
  })
  describe('complete Item Info requirements locale/theme/state declarations', () => {
    const shots = ['zh-CN', 'zh-TW', 'en', 'ja', 'de', 'ru', 'fr'].flatMap(locale =>
      ['dark', 'light'].flatMap(theme => ['delayed', 'empty', 'missing', 'unavailable', 'error', 'name-error'].map(state => ({
        path: `host-catalog-localization/item-requirements-${locale}-${theme}-${state}.png`,
      }))))
    const declarations = DECLARED_EVIDENCE.host!.filter(declaration => typeof declaration === 'object' && declaration.pattern?.test(shots[0]!.path))
    const registry: Registry = { host: declarations }
    it('accepts all 84 exact paths without replacing any pre-existing required evidence', () => {
      expect(shots).toHaveLength(84)
      expect(declarations).toHaveLength(1)
      expect(typeof declarations[0] === 'object' && declarations[0].required).toHaveLength(84)
      expect(validateDeclaredEntries(shots, 'host', registry)).toEqual(shots)
      // New screenshots alone cannot satisfy the full host union.
      expect(() => validateDeclaredEntries(shots, 'host', DECLARED_EVIDENCE)).toThrow(/Missing declared host screenshot/)
    })
    it.each(shots)('rejects missing $path', missing => {
      expect(() => validateDeclaredEntries(shots.filter(shot => shot !== missing), 'host', registry))
        .toThrow(/Missing declared host screenshot/)
    })
    it.each([
      'host-catalog-localization/item-requirements-es-dark-empty.png',
      'host-catalog-localization/item-requirements-en-sepia-empty.png',
      'host-catalog-localization/item-requirements-en-dark-success.png',
      'host-catalog-localization/item-requirements-en-dark-delayed-0.png',
      'host-catalog-localization/item-requirements-en-dark-empty.png.extra',
      'host-catalog-localization/nested/item-requirements-en-dark-empty.png',
      'other/item-requirements-en-dark-empty.png',
      'host-catalog-localization/../item-requirements-en-dark-empty.png',
    ])('rejects undeclared locale/theme/state/path %s', path => {
      expect(() => validateDeclaredEntries([...shots, { path }], 'host', registry)).toThrow(/Undeclared host screenshot/)
    })
  })
  describe('complete Characters locale/theme/state/scroll declarations', () => {
    const states = ['none', 'all-five', 'expanded', 'search', 'skill-info', 'avatar', 'empty', 'filter', 'roster-search', 'plans', 'import',
      'root-menu', 'new-dialog', 'builtin-menu', 'copy-dialog', 'custom-edit', 'preset', 'clear', 'saved', 'custom-menu', 'rename-dialog', 'renamed',
      'folder-new-dialog', 'folder-rename-dialog', 'folder-delete-dialog', 'discard-dialog', 'copied', 'paste-ready', 'delete-dialog', 'deleted',
      'clipboard-empty', 'clipboard-invalid', 'selection-unavailable', 'selection-invalid', 'selection-failed', 'preset-unavailable', 'preset-invalid',
      'preset-failed', 'unsaved', 'storage-failed', 'provided-points', 'catalog-unavailable', 'catalog-failed', 'production-unavailable', 'production-import']
    const positions: Record<string, number[]> = {
      'all-five': [0, 1], expanded: [0, 1, 2, 3], filter: [0, 1, 2, 3],
      'custom-edit': [0, 1, 2], preset: [0, 1, 2], clear: [0, 1, 2],
      copied: [0, 1, 2], 'paste-ready': [0, 1, 2], 'provided-points': [0, 1],
    }
    const shots = ['zh-CN', 'zh-TW', 'en', 'ja', 'de', 'ru', 'fr'].flatMap(locale =>
      ['dark', 'light'].flatMap(theme => states.flatMap(state =>
        (positions[state] ?? [0]).map(position => ({
          path: `keyed-settings-characters-synthetic-new/settings-characters-${locale}-${theme}-${state}-${position}.png`,
        })))))
    const declarations = DECLARED_EVIDENCE.settings!.filter(declaration => typeof declaration === 'object' && declaration.pattern?.test(shots[0]!.path))
    const registry: Registry = { settings: declarations }
    it('accepts the full matrix and extra scrolls but rejects unknown states', () => {
    expect(declarations).toHaveLength(1)
    expect(validateDeclaredEntries(shots, 'settings', registry)).toEqual(shots)
    const extra = { path: 'keyed-settings-characters-synthetic-new/settings-characters-ru-light-expanded-9.png' }
    expect(validateDeclaredEntries([...shots, extra], 'settings', registry)).toHaveLength(shots.length + 1)
    for (const suffix of ['en-dark-success-0', 'es-dark-none-0', 'de-unknown-expanded-1']) {
      expect(() => validateDeclaredEntries([...shots, { path: `keyed-settings-characters-synthetic-new/settings-characters-${suffix}.png` }], 'settings', registry)).toThrow(/Undeclared settings screenshot/)
    }
    })
    // Each omission is an independent case under the unchanged test timeout.
    // Every case still validates against the complete required matrix.
    it.each(shots)('rejects missing $path', missing => {
      expect(() => validateDeclaredEntries(shots.filter(shot => shot !== missing), 'settings', registry)).toThrow(/Missing declared settings screenshot/)
    })
  })
  it('requires all draft consent locale/theme/dialog states without changing transport or budgets', () => {
    const shots = ['zh-CN', 'zh-TW', 'en', 'ja', 'de', 'ru', 'fr'].flatMap(locale =>
      ['dark', 'light'].flatMap(theme => ['', '-save-failed', '-save-unavailable'].map(state => ({
        // Actual Playwright output truncates this suite's filename prefix.
        path: `keyed-settings-draft-trans-83bb6-e-and-opaque-retained-state-new/settings-draft-guard-${locale}-${theme}${state}.png`,
      }))))
    const declarations = DECLARED_EVIDENCE.settings!.filter(declaration => typeof declaration === 'object' && declaration.pattern?.test(shots[0]!.path))
    expect(declarations).toHaveLength(1)
    const registry: Registry = { settings: declarations }
    expect(validateDeclaredEntries(shots, 'settings', registry)).toEqual(shots)
    for (const missing of shots) expect(() => validateDeclaredEntries(shots.filter(shot => shot !== missing), 'settings', registry))
      .toThrow(/Missing declared settings screenshot/)
    expect(() => validateDeclaredEntries([...shots, { path: 'keyed-settings-draft-trans-83bb6-e-and-opaque-retained-state-new/settings-draft-guard-en-dark-other.png' }], 'settings', registry))
      .toThrow(/Undeclared settings screenshot/)
  })
  it('declares every account locale/theme/state and required scroll position without accepting unknown states', () => {
    const states = ['empty', 'multiple', 'no-encryption', 'relogin', 'port-busy', 'market-enabled']
    const shots = ['zh-CN', 'zh-TW', 'en', 'ja', 'de', 'ru', 'fr'].flatMap(locale =>
      ['dark', 'light'].flatMap(theme => states.flatMap(state =>
        (['empty', 'market-enabled'].includes(state) ? [0] : [0, 1]).map(position => ({
          path: `keyed-settings-accounts-synthetic-new/settings-accounts-${locale}-${theme}-${state}-${position}.png`,
        })))))
    const declarations = DECLARED_EVIDENCE.settings!.filter(declaration => typeof declaration === 'object' && declaration.pattern?.test(shots[0]!.path))
    expect(declarations).toHaveLength(1)
    const registry: Registry = { settings: declarations }
    expect(validateDeclaredEntries(shots, 'settings', registry)).toEqual(shots)
    for (const missing of shots) {
      expect(() => validateDeclaredEntries(shots.filter(shot => shot !== missing), 'settings', registry)).toThrow(/Missing declared settings screenshot/)
    }
    const extraScroll = { path: 'keyed-settings-accounts-synthetic-new/settings-accounts-fr-light-multiple-2.png' }
    expect(validateDeclaredEntries([...shots, extraScroll], 'settings', registry)).toHaveLength(shots.length + 1)
    for (const suffix of ['en-dark-success-0', 'es-dark-empty-0', 'en-unknown-empty-0']) {
      expect(() => validateDeclaredEntries([...shots, { path: `keyed-settings-accounts-synthetic-new/settings-accounts-${suffix}.png` }], 'settings', registry)).toThrow(/Undeclared settings screenshot/)
    }
  })
  it('retains duplicate-byte entries at both original paths and excludes unrouted attachment copies', () => {
    const f = fixture(), destination = join(f.root, 'restored')
    expect(f.manifest.inventory.count).toBe(2)
    expect(f.manifest.entries[0]!.sha256).toBe(f.manifest.entries[1]!.sha256)
    expect(verifyEvidence(f.archive, f.file, { sourceRoot: f.source, head }).manifest).toEqual(f.manifest)
    restoreEvidence(f.archive, f.file, destination, head)
    for (const entry of f.manifest.entries) expect(readFileSync(join(destination, entry.path))).toEqual(f.original)
    expect(existsSync(join(destination, f.dir, 'attachments'))).toBe(false)
  })
  it('preserves the measured lossless archive/runtime budgets', () => {
    expect(ARCHIVE_BUDGETS).toEqual({ settings: 120 * 1024 * 1024, share: 12 * 1024 * 1024, host: 75_497_472 })
    expect(ARCHIVE_CAP).toBe(125829120)
    expect(PACK_BUDGET_MS).toBe(60_000)
  })
  it.each(['share', 'host'])('keeps the %s whole-group archive without splitting directories', group => {
    const f = fixture(), directories = group === 'share' ? ['keyed-share-one', 'keyed-share-two']
      : ['host-catalog-localization', 'personal-fitting-localization']
    const paths = directories.map(directory => `${directory}/${group === 'share' ? 'share-' : ''}example.png`)
    for (const file of paths) {
      mkdirSync(join(f.source, file.split('/')[0]!)); writeFileSync(join(f.source, file), f.original)
    }
    const registry: Registry = { [group]: [{ paths }] }
    const manifests = packGroupArchives(f.source, f.output, group, head, { registry })
    expect(manifests).toHaveLength(1)
    expect(manifests[0]!.archive.name).toBe(`${group}.tar.br`)
    expect(manifests[0]!.entries).toHaveLength(2)
    expect(verifyGroup(join(f.output, group), group, { head, registry }).manifests).toEqual(manifests)
  })
  it.each(['host', 'share'])('accepts exactly the %s budget and rejects a manifest one byte above it', group => {
    const f = fixture(), directory = group === 'host' ? 'host-catalog-localization' : 'keyed-share-boundary'
    const file = `${directory}/${group === 'share' ? 'share-' : ''}boundary.png`
    mkdirSync(join(f.source, directory)); writeFileSync(join(f.source, file), f.original)
    const entries = [{ path: file, bytes: f.original.length, sha256: hash(f.original) }]
    const tool = transportBoundary(ARCHIVE_BUDGETS[group]!)
    const { manifest } = tool.buildArchive(f.source, group, head, entries, `${group}.tar.br`)
    expect(manifest.archive.bytes).toBe(ARCHIVE_BUDGETS[group])
    expect(() => tool.validateManifest(manifest, head)).not.toThrow()
    expect(tool.compress).toHaveBeenCalledOnce()
    expect(() => tool.validateManifest({ ...manifest, archive: { ...manifest.archive, bytes: manifest.archive.bytes + 1 } }, head))
      .toThrow(/Invalid evidence inventory\/archive totals/)
  })
  it.each(['host', 'share'])('rejects %s budget plus one before writing or splitting a whole-group pack', group => {
    const f = fixture(), directories = group === 'host'
      ? ['host-catalog-localization', 'personal-fitting-localization'] : ['keyed-share-one', 'keyed-share-two']
    const paths = directories.map(directory => `${directory}/${group === 'share' ? 'share-' : ''}boundary.png`)
    for (const file of paths) {
      mkdirSync(join(f.source, file.split('/')[0]!)); writeFileSync(join(f.source, file), f.original)
    }
    const output = join(f.root, 'boundary-output'); mkdirSync(output)
    const tool = transportBoundary(ARCHIVE_BUDGETS[group]! + 1)
    expect(() => tool.packGroupArchives(f.source, output, group, head, { registry: { [group]: [{ paths }] } }))
      .toThrow(`${group} evidence archive exceeds measured transport budget`)
    expect(tool.compress).toHaveBeenCalledOnce()
    expect(readdirSync(output)).toEqual([])
    for (const file of paths) expect(readFileSync(join(f.source, file))).toEqual(f.original)
  })
  it.each(['host', 'share'])('enforces the %s budget over the complete archive union, not per part', group => {
    const f = fixture(), directory = group === 'host' ? 'host-catalog-localization' : 'keyed-share-union'
    const entries = ['one', 'two'].map(name => ({
      path: `${directory}/${group === 'share' ? 'share-' : ''}${name}.png`, bytes: f.original.length, sha256: hash(f.original),
    }))
    // Stub only the already-verified manifest input to isolate aggregate budgeting.
    // Real decoding, hashes and exact unions remain exercised by the tests below.
    const toolRequire = createRequire(new URL('../../tools/review-evidence.cjs', import.meta.url))
    const source = readFileSync(new URL('../../tools/review-evidence.cjs', import.meta.url), 'utf8')
    const verify = runInNewContext(source + '\nverifyEvidence = (_archive, manifest) => ({ manifest }); verifyArchiveSet', {
      Buffer, module: { exports: {} }, require: toolRequire,
    }) as (archives: { manifestFile: Manifest }[], options: SetOptions) => { entries: Manifest['entries'] }
    const archives = entries.map(entry => ({ manifestFile: { ...f.manifest, group, entries: [entry],
      archive: { ...f.manifest.archive, bytes: ARCHIVE_BUDGETS[group]! / 2 } } }))
    const options = { group, head, expectedEntries: entries, registry: { [group]: [{ paths: entries.map(entry => entry.path) }] } }
    expect(verify(archives, options).entries).toEqual(entries)
    archives[1]!.manifestFile.archive.bytes++
    expect(() => verify(archives, options)).toThrow(`${group} evidence archive exceeds measured transport budget`)
  })
  it('splits by directory deterministically and verifies the exact archive union', () => {
    const f = fixture(), secondDir = 'keyed-settings-second', secondPath = `${secondDir}/settings-second.png`
    mkdirSync(join(f.source, secondDir)); writeFileSync(join(f.source, secondPath), Buffer.from('second PNG'))
    const registry: Registry = { settings: [{ paths: [...testPaths, secondPath] }] }
    const firstOutput = join(f.root, 'split-one'), secondOutput = join(f.root, 'split-two')
    mkdirSync(firstOutput); mkdirSync(secondOutput)
    const first = packGroupArchives(f.source, firstOutput, 'settings', head, { registry })
    // Recreate source files in reverse creation order; filesystem order is not input.
    for (const entry of [...f.manifest.entries].reverse()) {
      rmSync(join(f.source, entry.path)); writeFileSync(join(f.source, entry.path), f.original)
    }
    const second = packGroupArchives(f.source, secondOutput, 'settings', head, { registry })
    expect(first.map(manifest => manifest.archive.name)).toEqual(['settings-001.tar.br', 'settings-002.tar.br'])
    expect(first.map(manifest => manifest.archive.sha256)).toEqual(second.map(manifest => manifest.archive.sha256))
    const directory = join(firstOutput, 'settings')
    for (const file of readdirSync(directory)) {
      expect(readFileSync(join(directory, file))).toEqual(readFileSync(join(secondOutput, 'settings', file)))
    }
    const references = first.map(manifest => ({
      archiveFile: join(firstOutput, 'settings', manifest.archive.name),
      manifestFile: join(firstOutput, 'settings', manifest.archive.name.replace('.tar.br', '.manifest.json')),
    }))
    const union = verifyArchiveSet(references, { sourceRoot: f.source, group: 'settings', head, registry })
    const expected = [...f.manifest.entries, { path: secondPath, bytes: 10, sha256: hash(Buffer.from('second PNG')) }]
    expect(union.entries).toHaveLength(expected.length)
    expect(union.entries).toEqual(expect.arrayContaining(expected))
    expect(verifyGroup(directory, 'settings', { head, registry }).entries).toEqual(union.entries)
    expect(() => verifyGroup(directory, 'settings', { head: '2'.repeat(40), registry })).toThrow(/head/)
    expect(() => verifyArchiveSet(references.slice(0, 1), { sourceRoot: f.source, group: 'settings', head, registry })).toThrow(/union/)
    expect(() => verifyArchiveSet([...references, references[0]!], { sourceRoot: f.source, group: 'settings', head, registry })).toThrow(/Duplicate evidence path/)
    expect(() => verifyArchiveSet(references, { expectedEntries: f.manifest.entries, group: 'settings', head, registry })).toThrow(/union/)
    expect(() => verifyGroup(directory, 'settings', { head, registry: testRegistry })).toThrow(/Undeclared/)
    // A valid archive is not enough: the complete saved set must be present.
    const missing = references[1]!.archiveFile, moved = join(f.root, 'held.tar.br')
    renameSync(missing, moved)
    expect(() => verifyGroup(directory, 'settings', { head, registry })).toThrow(/Missing or stray/)
    const destination = join(f.root, 'restored-group')
    expect(() => restoreGroup(directory, 'settings', destination, { head, registry })).toThrow(/Missing or stray/)
    expect(existsSync(destination)).toBe(false)
    renameSync(moved, missing)
    writeFileSync(join(directory, 'stray.tar.br'), readFileSync(missing))
    expect(() => verifyGroup(directory, 'settings', { head, registry })).toThrow(/Missing or stray/)
    rmSync(join(directory, 'stray.tar.br'))
    // Corruption in a later part must fail before creating the unified destination.
    const intact = readFileSync(missing)
    writeFileSync(missing, Buffer.from('corrupt'))
    expect(() => restoreGroup(directory, 'settings', destination, { head, registry })).toThrow(/hash mismatch/)
    expect(existsSync(destination)).toBe(false)
    writeFileSync(missing, intact)
    restoreGroup(directory, 'settings', destination, { head, registry })
    for (const entry of union.entries) expect(readFileSync(join(destination, entry.path))).toEqual(readFileSync(join(f.source, entry.path)))
    expect(() => restoreGroup(directory, 'settings', destination, { head, registry })).toThrow(/EEXIST/)
    const linked = join(f.root, 'restore-link'); symlinkSync(f.source, linked, 'junction')
    expect(() => restoreGroup(directory, 'settings', join(linked, 'new'), { head, registry })).toThrow(/Linked/)
    for (const [index, reference] of references.entries()) {
      const destination = join(f.root, `restored-part-${index}`)
      const manifest = restoreEvidence(reference.archiveFile, reference.manifestFile, destination, head)
      for (const entry of manifest.entries) expect(readFileSync(join(destination, entry.path))).toEqual(readFileSync(join(f.source, entry.path)))
    }
  })
  it('fails loudly when a single directory archive exceeds the unchanged cap', () => {
    const root = mkdtempSync(join(tmpdir(), 'newfitlab-evidence-over-cap-')); roots.push(root)
    const source = join(root, 'test-results'), output = join(root, 'bundles'), directory = 'keyed-settings-over-cap'
    mkdirSync(join(source, directory), { recursive: true }); mkdirSync(output)
    const file = `${directory}/settings-over-cap.png`
    writeFileSync(join(source, file), randomBytes(ARCHIVE_CAP + 1))
    const registry: Registry = { settings: [{ paths: [file] }] }
    expect(() => packGroupArchives(source, output, 'settings', head, { registry })).toThrow(/120 MiB cap; single evidence group cannot be split/)
    expect(readdirSync(output)).toEqual([])
    expect(readFileSync(join(source, file)).length).toBe(ARCHIVE_CAP + 1)
  })
  it('accepts every declared shot, rejects a missing declaration, and rejects a stray PNG', () => {
    const f = fixture()
    expect(validateDeclaredEntries(f.manifest.entries, 'settings', testRegistry)).toEqual(f.manifest.entries)
    const missing: Registry = { settings: [{ paths: [...testPaths, 'keyed-settings-example/settings-declared.png'] }] }
    expect(() => validateDeclaredEntries(f.manifest.entries, 'settings', missing)).toThrow(/Missing declared settings screenshot/)
    expect(() => packGroupArchives(f.source, f.output, 'settings', head, { registry: missing })).toThrow(/Missing declared settings screenshot/)
    writeFileSync(join(f.source, f.dir, 'settings-stray.png'), f.original)
    const output = join(f.root, 'stray-bundles'); mkdirSync(output)
    expect(() => packGroup(f.source, output, 'settings', head, { registry: testRegistry })).toThrow(/Undeclared settings screenshot/)
  })
  it('requires every declared patterned state instead of accepting one regex match', () => {
    const declared = 'keyed-settings-example/settings-declared.png'
    const patterned: Registry = { settings: [{
      pattern: /^keyed-settings-example\/settings-(?:declared|other)\.png$/,
      required: [/^keyed-settings-example\/settings-declared\.png$/, /^keyed-settings-example\/settings-other\.png$/],
    }] }
    expect(() => validateDeclaredEntries([{ path: declared }], 'settings', patterned)).toThrow(/Missing declared settings screenshot/)
    expect(validateDeclaredEntries([{ path: declared }, { path: 'keyed-settings-example/settings-other.png' }], 'settings', patterned)).toHaveLength(2)
  })
  it('rejects wrong head, changed original content and extra original inventory', () => {
    const f = fixture()
    expect(() => verifyEvidence(f.archive, f.file, { head: '2'.repeat(40) })).toThrow(/head/)
    writeFileSync(join(f.source, f.dir, 'settings-extra.png'), f.original)
    expect(() => verifyEvidence(f.archive, f.file, { sourceRoot: f.source })).toThrow(/inventory changed/)
    rmSync(join(f.source, f.dir, 'settings-extra.png'))
    writeFileSync(join(f.source, f.manifest.entries[0]!.path), 'changed')
    expect(() => verifyEvidence(f.archive, f.file, { sourceRoot: f.source })).toThrow(/inventory changed/)
  })
  it('rejects corrupted compressed bytes before creating a restore destination', () => {
    const f = fixture(), bytes = readFileSync(f.archive), destination = join(f.root, 'restore')
    bytes[0] = bytes[0]! ^ 255; writeFileSync(f.archive, bytes)
    expect(() => restoreEvidence(f.archive, f.file, destination)).toThrow(/hash mismatch/)
    expect(existsSync(destination)).toBe(false)
  })
  it('rejects PNG corruption even when the archive hash is updated', () => {
    const f = fixture()
    f.tarChange(tar => { tar[512] = tar[512]! ^ 255; return tar })
    expect(() => verifyEvidence(f.archive, f.file)).toThrow(/PNG hash/)
  })
  it('rejects compressed trailing bytes even when the archive hash is updated', () => {
    const f = fixture(), bytes = Buffer.concat([readFileSync(f.archive), Buffer.from('trailing')])
    writeFileSync(f.archive, bytes)
    f.manifest.archive.bytes = bytes.length; f.manifest.archive.sha256 = hash(bytes); f.rewrite()
    expect(() => verifyEvidence(f.archive, f.file)).toThrow(/Trailing compressed/)
  })
  it('rejects trailing tar data, nonzero padding and altered tar headers', () => {
    for (const kind of ['trailing', 'padding', 'header']) {
      const f = fixture()
      f.tarChange(tar => {
        if (kind === 'trailing') return Buffer.concat([tar, Buffer.from('extra')])
        tar[kind === 'padding' ? 512 + f.original.length : 156] = 1; return tar
      })
      expect(() => verifyEvidence(f.archive, f.file)).toThrow()
    }
  })
  it.each(['../outside.png', '/outside.png', 'C:/outside.png', 'dir\\outside.png', 'dir/../outside.png', 'dir/CON.png', 'dir/file.'])('rejects unsafe manifest path %s before writes', name => {
    const f = fixture(), destination = join(f.root, 'restore')
    f.manifest.entries[0]!.path = name; f.rewrite()
    expect(() => restoreEvidence(f.archive, f.file, destination)).toThrow(/Unsafe/)
    expect(existsSync(destination)).toBe(false)
  })
  it('rejects duplicate and case-folded path collisions and wrong inventory totals', () => {
    const f = fixture()
    f.manifest.entries[1]!.path = f.manifest.entries[0]!.path.toUpperCase(); f.rewrite()
    expect(() => verifyEvidence(f.archive, f.file)).toThrow(/collision/)
    const other = fixture(); other.manifest.inventory.count++; other.rewrite()
    expect(() => verifyEvidence(other.archive, other.file)).toThrow(/totals/)
  })
  it('refuses existing destinations and stale bundles without overwriting them', () => {
    const f = fixture(), destination = join(f.root, 'existing')
    mkdirSync(destination); writeFileSync(join(destination, 'keep'), 'unchanged')
    expect(() => restoreEvidence(f.archive, f.file, destination)).toThrow(/EEXIST/)
    expect(readFileSync(join(destination, 'keep'), 'utf8')).toBe('unchanged')
    expect(() => packGroup(f.source, f.output, 'settings', head, { registry: testRegistry })).toThrow(/EEXIST/)
  })
  it('rejects linked source/destination parents and explicitly fails missing screenshots', () => {
    const f = fixture(), linked = join(f.root, 'linked')
    symlinkSync(f.source, linked, 'junction')
    expect(() => packGroup(linked, f.output, 'settings', head)).toThrow(/Linked/)
    expect(() => restoreEvidence(f.archive, f.file, join(linked, 'restore'))).toThrow(/Linked/)
    expect(() => packGroup(f.source, f.output, 'host', head)).toThrow(/No host screenshots/)
  })
  it('CLI packaging keeps early/missing-evidence failures fatal and preserves original files for fallback', () => {
    const f = fixture(), output = join(f.root, 'new-parent', 'bundle')
    const result = spawnSync(process.execPath, ['tools/review-evidence.cjs', 'pack', f.source, output, head], { encoding: 'utf8' })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Undeclared settings screenshot')
    for (const entry of f.manifest.entries) expect(readFileSync(join(f.source, entry.path))).toEqual(f.original)
    const workflow = readFileSync('.github/workflows/ci.yml', 'utf8')
    const steps = workflow.split(/^      - /m).slice(1)
    for (const step of steps.filter(step => !step.startsWith('uses: actions/upload-artifact@v4'))) {
      expect(step).not.toContain('continue-on-error:')
    }
    expect(steps.find(step => step.startsWith('name: Package and verify lossless'))).toContain('if: always()')
    expect(workflow).toContain('if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }')
    for (const fallback of ['test-results/keyed-settings-*/settings-*.png', 'test-results/keyed-share-*/share-*.png',
      'test-results/host-catalog-localization/*.png', 'test-results/personal-fitting-localization/*.png']) expect(workflow).toContain(fallback)
    expect(workflow).toContain('        if: failure()')
  })
  it('reports an absent results directory explicitly without converting it into evidence success', () => {
    const f = fixture(), missing = join(f.root, 'not-created'), output = join(f.root, 'new-parent', 'bundle')
    const result = spawnSync(process.execPath, ['tools/review-evidence.cjs', 'pack', missing, output, head], { encoding: 'utf8' })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('No test-results directory exists after an early test failure')
    expect(existsSync(output)).toBe(false)
  })
})
