import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, symlinkSync, readlinkSync, lstatSync, unlinkSync, existsSync } from 'node:fs'
import { join, resolve, parse } from 'node:path'
import { describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
const require = createRequire(import.meta.url)
const { POLICY, capacity, waitForDWrite, registerProduction, child, measureScratch, awaitPackCapacity } = require('../../tools/gui-artifact-registry.cjs')
const GiB = 1024 ** 3
const sample = { dFree: 15 * GiB, eFree: 51 * GiB, sharedEBytes: 39 * GiB }
function proofParent() {
  // Rejection-test links must never appear even briefly in production E scratch.
  // E validation mirrors require an explicit small, reliable-D proof destination;
  // never silently reroute a failed E write or touch historical rejected links.
  const parent = resolve(process.env.GUI_RETENTION_PROOF_PARENT || 'output/retention-proofs')
  if (process.platform === 'win32' && parse(parent).root.toUpperCase() === 'E:\\') {
    throw Error('Set GUI_RETENTION_PROOF_PARENT to an explicit reliable-D isolated proof directory')
  }
  mkdirSync(parent, { recursive: true })
  require('../../tools/gui-artifact-registry.cjs').plain(parent)
  return parent
}
function fixture(prefix: string) { return mkdtempSync(join(proofParent(), prefix)) }
function withTestJunction(target: string, link: string, action: () => void) {
  const expected = resolve(target)
  let created = false
  try {
    symlinkSync(target, link, 'junction')
    created = true
    action()
  } finally {
    if (created) {
      if (!lstatSync(link).isSymbolicLink() || readlinkSync(link) !== expected) throw Error('Test link changed; retain for inspection')
      // Nonrecursive unlink of only the new link created immediately above.
      unlinkSync(link)
      console.info('[retention-link]', JSON.stringify({ creatorPid: process.pid, path: link, target: expected,
        linkAbsent: !existsSync(link), targetRetained: existsSync(target), recursive: false }))
    }
  }
}
describe('GUI artifact capacity and protected production registrations', () => {
  it('keeps exact 15/30/5GiB D thresholds and affects only planned writes', () => {
    expect(capacity(sample).cleanupD).toBe(false)
    expect(capacity({ ...sample, dFree: 15 * GiB - 1 }).cleanupD).toBe(true)
    expect(capacity({ ...sample, dFree: 30 * GiB }).targetReached).toBe(true)
    expect(capacity({ ...sample, dFree: 30 * GiB - 1 }).targetReached).toBe(false)
    expect(capacity({ ...sample, dFree: 5 * GiB - 1 }).pauseAffectedDWrite).toBe(false)
    expect(capacity({ ...sample, dFree: 5 * GiB - 1, plannedD: 1 }).pauseAffectedDWrite).toBe(true)
    expect(capacity({ ...sample, dFree: 5 * GiB, plannedD: 1 }).pauseAffectedDWrite).toBe(false)
    expect(capacity({ ...sample, plannedD: 15 * GiB }).pauseAffectedDWrite).toBe(true)
  })
  it('enforces whole shared E root40GiB and remaining50GiB, including planned bytes', () => {
    expect(capacity({ ...sample, plannedE: GiB }).allowEWrite).toBe(true)
    expect(capacity({ ...sample, plannedE: GiB + 1 }).allowEWrite).toBe(false)
    expect(capacity({ ...sample, sharedEBytes: 0, eFree: 50 * GiB, plannedE: 1 }).allowEWrite).toBe(false)
    expect(() => capacity({ ...sample, eFree: NaN })).toThrow('unavailable')
    expect(() => capacity({ ...sample, sharedEBytes: -1 })).toThrow('unavailable')
  })
  it('resumes only the affected write automatically and supports cancellation, no scheduler', async () => {
    let calls = 0, waits = 0
    const reading = await waitForDWrite(async () => ({ ...sample, dFree: ++calls === 1 ? 4 * GiB : 6 * GiB }),
      { plannedD: GiB, wait: async () => { waits++ } })
    expect(waits).toBe(1); expect(reading.dFree).toBe(6 * GiB)
    const control = new AbortController(); control.abort()
    await expect(waitForDWrite(async () => sample, { plannedD: 1, signal: control.signal })).rejects.toThrow('cancelled')
    await expect(waitForDWrite(async () => { throw Error('IO failure') }, { plannedD: 1 })).rejects.toThrow('IO failure')
  })
  it('writes run/task/TTL/references/restore maps durably without authorizing cleanup or overwriting', () => {
    // Retained tiny synthetic proof; no recursive test cleanup touches a production path.
    const root = fixture('gui-retention-')
    const originals = join(root, 'originals'), pack = join(root, 'pack')
    mkdirSync(originals); mkdirSync(pack); mkdirSync(join(pack, 'host'))
    writeFileSync(join(pack, 'host/host.tar.br'), 'synthetic archive')
    const head = 'a'.repeat(40), hash = 'b'.repeat(64)
    const manifests = [{ head, group: 'host', archive: { name: 'host.tar.br', bytes: 17, sha256: hash },
      entries: [{ path: 'host-catalog-localization/a.png', bytes: 3, sha256: hash }] }]
    const result = registerProduction(originals, pack, head, manifests,
      { GITHUB_RUN_ID: '123', GITHUB_JOB: 'ci', AO_SESSION_ID: 'synthetic', GITHUB_RUN_ATTEMPT: '1' }, new Date('2026-10-26T00:00:00Z'))
    const actual = JSON.parse(readFileSync(result.file, 'utf8'))
    expect(actual).toMatchObject({ run: '123', task: 'ci', attempt: '1', owner: 'synthetic',
      retainUntil: '2026-10-27T00:00:00.000Z', state: 'produced-not-terminal', reproducible: false,
      automaticDeletionAuthorized: false, terminalBindingRequired: true })
    expect(actual.references).toHaveLength(2)
    expect(actual.restoreMap).toEqual([{ original: 'host-catalog-localization/a.png', member: 'host-catalog-localization/a.png',
      archive: 'host/host.tar.br', bytes: 3, sha256: hash, archiveSHA256: hash }])
    expect(() => registerProduction(originals, pack, head, manifests)).toThrow()
    for (const unsafe of ['../outside', '/outside', 'C:/outside', 'x:stream', 'a/../b', 'a\\b']) {
      expect(() => child(root, unsafe)).toThrow('Unsafe')
    }
    const linked = join(root, 'linked')
    withTestJunction(pack, linked, () => expect(() => child(linked, 'host.tar.br')).toThrow('Linked'))
    expect(existsSync(linked)).toBe(false)
    expect(readFileSync(join(pack, 'host/host.tar.br'), 'utf8')).toBe('synthetic archive')
    expect(POLICY.ttlHours).toBe(24)
  })
  it('measures bounded scratch without following junctions, failing closed on incomplete/IO measurement', () => {
    const root = fixture('gui-scratch-measure-')
    writeFileSync(join(root, 'file'), '123')
    mkdirSync(join(root, 'nested')); writeFileSync(join(root, 'nested/other'), '4567')
    const target = join(root, 'nested'), link = join(root, 'link')
    withTestJunction(target, link, () => expect(measureScratch(root).bytes).toBe(7))
    expect(existsSync(link)).toBe(false)
    expect(() => withTestJunction(target, link, () => { throw Error('synthetic assertion failure') })).toThrow('synthetic assertion failure')
    expect(existsSync(link)).toBe(false)
    expect(readFileSync(join(target, 'other'), 'utf8')).toBe('4567')
    const occupied = join(root, 'occupied-link-name'); writeFileSync(occupied, 'unrelated retained fixture')
    expect(() => withTestJunction(target, occupied, () => {})).toThrow()
    expect(readFileSync(occupied, 'utf8')).toBe('unrelated retained fixture')
    expect(() => measureScratch(root, { maxEntries: 1 })).toThrow('incomplete')
    expect(() => measureScratch(root, { maxMs: 0 })).toThrow('incomplete')
    if (process.platform === 'win32') expect(() => measureScratch(root, { maxMs: 1 })).toThrow('incomplete')
    expect(() => measureScratch(join(root, 'absent'))).toThrow()
  })
  if (process.platform === 'win32') {
    it('pauses/resumes only a D pack write and refuses E capacity/IO failure without fallback', async () => {
      const root = fixture('gui-pack-capacity-')
      mkdirSync(join(root, 'host-catalog-localization')); writeFileSync(join(root, 'host-catalog-localization/a.png'), '123')
      let calls = 0, waited = 0
      await awaitPackCapacity(root, 'D:/synthetic-pack-output', {
        statfs: () => ({ bavail: ++calls === 1 ? 4 * GiB : 6 * GiB, bsize: 1 }),
        wait: async () => { waited++ }, log: () => {},
      })
      expect(waited).toBe(1)
      await expect(awaitPackCapacity(root, 'E:/AO-Scratch-NewFitlab/gui/synthetic', {
        measure: () => ({ bytes: 40 * GiB }), statfs: () => ({ bavail: 100 * GiB, bsize: 1 }),
      })).rejects.toThrow('no D fallback')
      await expect(awaitPackCapacity(root, 'E:/AO-Scratch-NewFitlab/gui/synthetic', {
        measure: () => { throw Error('E IO failure') },
      })).rejects.toThrow('E IO failure')
    })
    it('executes isolated Windows restore/delete/budget/cursor guards with quiet owned E-TEMP', () => {
      const scratch = 'E:/AO-Scratch-NewFitlab', measurement = measureScratch(scratch)
      const { statfsSync } = require('node:fs')
      const space = statfsSync('E:/')
      expect(capacity({ dFree: 0, eFree: space.bavail * space.bsize, sharedEBytes: measurement.bytes, plannedE: 2 * 1024 ** 2 }).allowEWrite).toBe(true)
      const temporary = join(scratch, 'gui/temp', process.env.AO_SESSION_ID || 'gui-ci', `retention-${randomUUID()}`)
      mkdirSync(temporary, { recursive: true })
      const isolatedProofs = join(proofParent(), `owned-pwsh-${randomUUID()}`)
      const result = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-File', 'tools/retention/Test-ArchivedScreenshots.ps1',
        '-ProofParent', isolatedProofs], { encoding: 'utf8', windowsHide: true,
        timeout: 15000, env: { ...process.env, TEMP: temporary, TMP: temporary } })
      console.info('[retention-owned-test]', JSON.stringify({ pid: result.pid, status: result.status,
        signal: result.signal, error: result.error?.message || null, temporary, isolatedProofs,
        linkRecords: result.stdout?.split('\n').filter(line => line.startsWith('[retention-link]')) }))
      expect(result.error, result.stdout + result.stderr).toBeUndefined()
      expect(result.status, result.stdout + result.stderr).toBe(0)
      expect(result.stdout).toContain('PASS: delete-journal-restore exact bytes')
      expect(result.stdout).toContain('PASS: zero remaining read budget performs no probes')
      expect(result.stdout).toContain('PASS: callee receives only remaining time/scan/read, unchanged delete budget')
      expect(result.stdout).toContain('PASS: returned counters include both probes and callee exactly once')
    }, 30000)
  }
})
