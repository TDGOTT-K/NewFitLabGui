import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { gzipSync } from 'node:zlib'
import { ReplayStore, readReplay } from '../../../desktop/combat-replay.cjs'
import { HostCombatClient } from '../../../desktop/host-combat-client.cjs'
import { frame as decodeFrame, manifest as decodeManifest, record as decodeRecord } from '../../../desktop/combat-contract.cjs'
import type { Frame, Manifest, TickRecord } from './types'
import input from '../../../tests/fixtures/combat-replay-v1/rifter.request.json'
import opened from '../../../tests/fixtures/combat-replay-v1/rifter.response.json'
import stepped from '../../../tests/fixtures/combat-replay-v1/step.response.json'

const directories: string[] = []
function file(bytes: Buffer) {
  const directory = mkdtempSync(join(tmpdir(), 'gui-combat-replay-test-'))
  directories.push(directory)
  const path = join(directory, 'synthetic.nfreplay.jsonl.gz'); writeFileSync(path, bytes); return path
}
afterEach(() => {
  for (const directory of directories.splice(0)) {
    if (resolve(directory).startsWith(resolve(tmpdir()) + '\\') && directory.includes('gui-combat-replay-test-')) rmSync(directory, { recursive: true })
  }
})
function rows(): Record<string, unknown>[] {
  return [
    { type: 'header', manifest: opened.manifest, ruleSet: {}, input, bundles: {}, initialState: { ships: [] } },
    { type: 'tick', tick: 0, frame: opened.frame, record: null },
    ...stepped.frames.map((frame, i) => ({ type: 'tick', tick: frame.tick, frame, record: stepped.records[i] })),
    { type: 'footer', ticks: 2, finalHash: stepped.frames[1]!.hash, completed: false },
  ]
}
function encoded(data = rows()) { return gzipSync(data.map(row => JSON.stringify(row)).join('\n') + '\n') }
describe('read-only gzip JSONL source', () => {
  it('random-seeks the same golden frames/records/manifest/entities and never changes the file', async () => {
    const bytes = encoded(), path = file(bytes), store = await readReplay(path)
    expect(store.frame(2)).toEqual(stepped.frames[1]); expect(store.frame(0)).toEqual(opened.frame)
    expect(store.record(0)).toBeNull(); expect(store.record(1)).toEqual(stepped.records[0])
    expect(store.entity('r1', 2)).toEqual(opened.manifest.entities[0])
    expect(store.entity('missing', 2)).toBeNull(); expect(store.frame(3)).toBeNull()
    expect(store.manifest).toEqual(opened.manifest); expect(readFileSync(path)).toEqual(bytes)
    let calls = 0
    const client = new HostCombatClient({ request: async () => { calls++; throw new Error('No Host access for replay') } })
    const status = await client.openReplay(path), id = status.sourceId
    expect(status).toMatchObject({ mode: 'replay', revision: null, stopped: true })
    expect(await client.frame(id, 2)).toEqual(store.frame(2))
    expect(await client.record(id, 2)).toEqual(store.record(2))
    expect(await client.entity(id, 'r1', 2)).toEqual(store.entity('r1', 2))
    expect(() => client.step(id)).toThrow('read-only')
    expect(() => client.apply(id, { owner: 'red', commands: [] })).toThrow('read-only')
    await expect(client.export(id, path)).rejects.toMatchObject({ code: 'REPLAY_READ_ONLY' })
    await client.close(id); expect(calls).toBe(0); expect(readFileSync(path)).toEqual(bytes)
  })
  it('indexes spawned metadata before random seek, including entities born and gone inside one tick', () => {
    const store = new ReplayStore(decodeManifest(opened.manifest))
    store.append(decodeFrame(opened.frame), null)
    const frame = decodeFrame(structuredClone(stepped.frames[0]))
    const entity = { ...structuredClone(opened.manifest.entities[0]!), id: 'projectile', kind: 'missile' as const,
      ownerId: 'r1', parentId: 'r1/high:0' }
    frame.events = [
      { seq: 0, timeUs: 10, kind: 'spawned', sourceId: 'r1', targetId: null, module: 'high:0',
        entity: entity as unknown as import('./types').Json, pos: [0, 0, 0], vel: [0, 0, 0], heading: [1, 0, 0] },
      { seq: 1, timeUs: 20, kind: 'despawned', sourceId: 'r1', targetId: null, module: 'high:0',
        entityId: 'projectile', reason: 'impact', pos: [1, 0, 0] },
    ]
    store.append(frame, decodeRecord(stepped.records[0]))
    store.append(decodeFrame(stepped.frames[1]), decodeRecord(stepped.records[1]))
    expect(store.entity('projectile', 0)).toBeNull()
    expect(store.entity('projectile', 2)).toEqual(entity)
    expect(store.frame(1)?.entities.map(e => e.id)).not.toContain('projectile')
    expect(() => { store.entity('projectile', 2)!.name = 'mutated' }).toThrow()
  })
  it.each(['missing-header', 'missing-zero', 'gap', 'record-tick', 'footer-hash', 'truncated', 'after-footer',
    'schema', 'nonfinite-vector', 'unknown-entity', 'unsafe-seed', 'missing-record', 'bad-event-sequence'])
  ('rejects %s without accepting partial playback', async problem => {
    const data = structuredClone(rows())
    if (problem === 'missing-header') data.shift()
    if (problem === 'missing-zero') data.splice(1, 1)
    if (problem === 'gap') data.splice(2, 1)
    if (problem === 'record-tick') (data[2]!.record as TickRecord).tick = 2
    if (problem === 'footer-hash') data.at(-1)!.finalHash = 'wrong'
    if (problem === 'truncated') data.pop()
    if (problem === 'after-footer') data.push({ type: 'footer' })
    if (problem === 'schema') (data[0]!.manifest as Manifest).schemaVersion = 'unknown' as never
    if (problem === 'nonfinite-vector') (data[2]!.frame as Frame).entities[0]!.pos[0] = Infinity
    if (problem === 'unknown-entity') (data[2]!.frame as Frame).entities[0]!.id = 'unknown'
    if (problem === 'unsafe-seed') (data[0]!.manifest as Manifest).seed = Number.MAX_SAFE_INTEGER + 1
    if (problem === 'missing-record') data[2]!.record = null
    if (problem === 'bad-event-sequence') {
      const event = { seq: 1, timeUs: 1000000, kind: 'new-event', sourceId: null, targetId: null, module: null }
      ;(data[2]!.frame as Frame).events = [event, event]
    }
    await expect(readReplay(file(encoded(data)))).rejects.toMatchObject({ code: 'REPLAY_INVALID' })
  })
  it('bounds compressed/decompressed data, single lines, UTF-8 and malformed gzip', async () => {
    await expect(readReplay(file(encoded()), { maxBytes: 3000 })).rejects.toMatchObject({ code: 'REPLAY_INVALID' })
    await expect(readReplay(file(encoded()), { maxLineBytes: 100 })).rejects.toMatchObject({ code: 'REPLAY_INVALID' })
    await expect(readReplay(file(Buffer.from('not gzip')))).rejects.toMatchObject({ code: 'REPLAY_INVALID' })
    await expect(readReplay(file(gzipSync(Buffer.from([0xff, 0x0a]))))).rejects.toMatchObject({ code: 'REPLAY_INVALID' })
    const bytes = encoded()
    await expect(readReplay(file(bytes.subarray(0, bytes.length - 8)))).rejects.toMatchObject({ code: 'REPLAY_INVALID' })
  })
  it('requires one checkpoint after each 300th tick, preserving opaque recorded Memory', async () => {
    const data = rows().slice(0, 2)
    data[0] = { ...data[0], input: { ...input, durationSeconds: 300 } }
    for (let tick = 1; tick <= 300; tick++) data.push({ type: 'tick', tick,
      frame: { ...stepped.frames[0], tick, timeUs: tick * 1000000 }, record: { ...stepped.records[0], tick } })
    data.push({ type: 'checkpoint', tick: 300, memory: { red: 'not executed' } },
      { type: 'footer', ticks: 300, finalHash: stepped.frames[0]!.hash, completed: true })
    expect((await readReplay(file(encoded(data)))).tick).toBe(300)
    data.splice(-2, 1)
    await expect(readReplay(file(encoded(data)))).rejects.toMatchObject({ code: 'REPLAY_INVALID' })
  })
})
