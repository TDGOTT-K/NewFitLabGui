import { createRequire } from 'node:module'
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
type Entry = { path: string; bytes: number; sha256: string }
const { inventory, verifyCandidate, launcher } = require('../../tools/build-candidate.cjs') as {
  inventory(root: string): Promise<Entry[]>; verifyCandidate(root: string, entries: Entry[]): Promise<void>
  launcher(hash: string): string
}
const roots: string[] = []
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }) })
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'newfitlab-candidate-test-')); roots.push(root)
  await mkdir(join(root, 'app')); await writeFile(join(root, 'app/main.cjs'), 'inert test payload')
  return { root, entries: await inventory(root) }
}
describe('portable candidate preparation without native execution', () => {
  it('binds exact nested bytes and rejects changed, missing or extra payload', async () => {
    const { root, entries } = await fixture()
    expect(entries).toEqual([{ path: 'app/main.cjs', bytes: 18, sha256: expect.stringMatching(/^[a-f0-9]{64}$/) }])
    await verifyCandidate(root, entries)
    await writeFile(join(root, 'extra'), 'unreviewed')
    await expect(verifyCandidate(root, entries)).rejects.toThrow('inventory/hash mismatch')
    await rm(join(root, 'extra')); await writeFile(join(root, 'app/main.cjs'), 'changed')
    await expect(verifyCandidate(root, entries)).rejects.toThrow('inventory/hash mismatch')
    await rm(join(root, 'app/main.cjs'))
    await expect(verifyCandidate(root, entries)).rejects.toThrow('inventory/hash mismatch')
  })
  it('rejects linked directories without following them', async () => {
    const { root } = await fixture()
    await symlink(join(root, 'app'), join(root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir')
    await expect(inventory(root)).rejects.toThrow('Linked candidate entry')
  })
  it('keeps the manual visible entry separate from preflight, isolated data and unchanged security', async () => {
    const text = launcher('a'.repeat(64))
    expect(() => launcher('not-a-digest')).toThrow('Invalid manifest digest')
    expect(text).toContain('native focus/preload/full visual/fullpack gates still pending')
    expect(text).toContain("$env:FITLAB_GUI_DATA_ROOT = Join-Path $candidateRoot 'candidate-data'")
    expect(text).toContain('tools/verify-host-artifact.cjs')
    expect(text).toContain('Fixed Host preflight failed; no GUI started')
    expect(text).toContain('Get-FileHash')
    expect(text).not.toMatch(/ExecutionPolicy\s+Bypass|no-sandbox|disable-web-security|FITLAB_DEV_URL\s*=/i)
    const main = await readFile(new URL('../../desktop/main.cjs', import.meta.url), 'utf8')
    expect(main).toContain('contextIsolation: true'); expect(main).toContain('sandbox: true'); expect(main).toContain('nodeIntegration: false')
  })
})
