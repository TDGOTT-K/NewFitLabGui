import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brotliCompressSync, brotliDecompressSync } from 'node:zlib'
import { spawnSync } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
type Manifest = { format: number; group: string; head: string; tarBytes: number;
  inventory: { count: number; bytes: number; directories: Record<string, { count: number; bytes: number }> };
  archive: { name: string; bytes: number; sha256: string }; entries: { path: string; bytes: number; sha256: string }[] }
const { packGroup, verifyEvidence, restoreEvidence, EXPECTED_COUNTS, ARCHIVE_BUDGETS, PACK_BUDGET_MS } = require('../../tools/review-evidence.cjs') as {
  packGroup(root: string, output: string, group: string, head: string): Manifest
  verifyEvidence(archive: string, manifest: string, options?: { sourceRoot?: string; head?: string }): { manifest: Manifest }
  restoreEvidence(archive: string, manifest: string, destination: string, head?: string): Manifest
  EXPECTED_COUNTS: Record<string, number>
  ARCHIVE_BUDGETS: Record<string, number>
  PACK_BUDGET_MS: number
}
const roots: string[] = [], head = '1'.repeat(40)
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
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
  const manifest = packGroup(source, output, 'settings', head)
  const archive = join(output, 'settings', 'settings.tar.br'), file = join(output, 'settings', 'settings.manifest.json')
  const rewrite = () => writeFileSync(file, JSON.stringify(manifest))
  const tarChange = (change: (tar: Buffer) => Buffer) => {
    const archiveBytes = brotliCompressSync(change(brotliDecompressSync(readFileSync(archive))))
    writeFileSync(archive, archiveBytes)
    manifest.archive.bytes = archiveBytes.length; manifest.archive.sha256 = hash(archiveBytes); rewrite()
  }
  return { root, source, output, dir, original, manifest, archive, file, rewrite, tarChange }
}
describe('lossless screenshot review evidence transport', () => {
  it('retains duplicate-byte entries at both original paths and excludes unrouted attachment copies', () => {
    const f = fixture(), destination = join(f.root, 'restored')
    expect(f.manifest.inventory.count).toBe(2)
    expect(f.manifest.entries[0]!.sha256).toBe(f.manifest.entries[1]!.sha256)
    expect(verifyEvidence(f.archive, f.file, { sourceRoot: f.source, head }).manifest).toEqual(f.manifest)
    restoreEvidence(f.archive, f.file, destination, head)
    for (const entry of f.manifest.entries) expect(readFileSync(join(destination, entry.path))).toEqual(f.original)
    expect(existsSync(join(destination, f.dir, 'attachments'))).toBe(false)
  })
  it('pins the audited 1282-path inventory and measured lossless archive/runtime budgets', () => {
    expect(EXPECTED_COUNTS).toEqual({ settings: 890, share: 84, host: 308 })
    expect(Object.values(EXPECTED_COUNTS).reduce((sum, count) => sum + count, 0)).toBe(1282)
    expect(ARCHIVE_BUDGETS).toEqual({ settings: 120 * 1024 * 1024, share: 12 * 1024 * 1024, host: 58 * 1024 * 1024 })
    expect(PACK_BUDGET_MS).toBe(60_000)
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
    expect(() => packGroup(f.source, f.output, 'settings', head)).toThrow(/EEXIST/)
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
    expect(result.stderr).toContain('Expected 890 settings screenshots, found 2')
    for (const entry of f.manifest.entries) expect(readFileSync(join(f.source, entry.path))).toEqual(f.original)
    const workflow = readFileSync('.github/workflows/ci.yml', 'utf8')
    expect(workflow).not.toContain('continue-on-error:')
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
