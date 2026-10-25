import { describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { HostCombatClient } from '../../../desktop/host-combat-client.cjs'
import inputFixture from '../../../tests/fixtures/combat-replay-v1/rifter.request.json'
import { input as decodeInput } from '../../../desktop/combat-contract.cjs'
import opened from '../../../tests/fixtures/combat-replay-v1/rifter.response.json'
import applied from '../../../tests/fixtures/combat-replay-v1/apply.response.json'
import stepped from '../../../tests/fixtures/combat-replay-v1/step.response.json'
import ranged from '../../../tests/fixtures/combat-replay-v1/frames.response.json'
import observed from '../../../tests/fixtures/combat-replay-v1/observe.response.json'
import errors from '../../../tests/fixtures/combat-replay-v1/errors.json'
import provenance from '../../../tests/fixtures/combat-replay-v1/provenance.json'

const require = createRequire(import.meta.url)
const input = decodeInput(inputFixture)
const { HostError } = require('../../../desktop/host-transport.cjs')
const fault = (index: number) => {
  const error = errors[index]!.error
  return new HostError(error.code, error.message, error.data)
}
function harness() {
  const request = vi.fn(async (method: string, params?: unknown): Promise<unknown> => {
    const p = params as Record<string, unknown>
    if (method === 'scenario.open') return structuredClone(opened)
    if (method === 'scenario.apply') return { ...applied, opId: p.opId, revision: Number(p.expectedRevision) + 1 }
    if (method === 'scenario.step') return { ...structuredClone(stepped), opId: p.opId, revision: Number(p.expectedRevision) + 1 }
    if (method === 'scenario.frames') return { frames: ranged.frames.slice(Number(p.fromTick), Number(p.toTick) + 1),
      records: ranged.records.slice(Number(p.fromTick), Number(p.toTick) + 1) }
    if (method === 'scenario.observe') return structuredClone(observed)
    if (method === 'scenario.export') return { bytes: 100, ticks: 2, finalHash: stepped.frames[1]!.hash }
    if (method === 'scenario.cancel' || method === 'scenario.close') return {}
    throw new Error(`Unexpected ${method}`)
  })
  const client = new HostCombatClient({ request }, { retryDelayMs: 0 })
  return { client, request }
}
describe('golden combat-replay-v1 client', () => {
  it('retains all eight byte-authenticated upstream fixtures, not generated GUI expectations', () => {
    expect(provenance.files).toHaveLength(8)
    for (const file of provenance.files) {
      // Normalize worktree CRLF only; the provenance pins the upstream LF Git blob.
      const bytes = readFileSync(new URL(`../../../tests/fixtures/combat-replay-v1/${file.path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(file.sha256)
    }
  })
  it('serves all eight methods and one manifest/frame/record/entity read boundary', async () => {
    const { client, request } = harness(), status = await client.open(input), id = status.sourceId
    expect(status).toMatchObject({ mode: 'live', tick: 0, revision: 0, recordBytes: null, pending: null })
    expect(await client.record(id, 0)).toBeNull()
    expect(await client.apply(id, { owner: 'red', commands: [] })).toMatchObject({ revision: 1, effectiveTick: 1 })
    expect(await client.step(id, { ticks: 2 })).toMatchObject({ revision: 2, tick: 2, completed: true })
    expect(client.manifest(id)).toEqual(opened.manifest)
    expect(await client.frames(id, 0, 2)).toEqual(ranged)
    expect(await client.frame(id, 2)).toEqual(stepped.frames[1])
    expect(await client.record(id, 2)).toEqual(stepped.records[1])
    expect(await client.entity(id, 'r1', 2)).toEqual(opened.manifest.entities[0])
    expect(await client.frame(id, 3)).toBeNull()
    expect(await client.observe(id, 'red')).toEqual(observed)
    await client.cancel(id); await client.export(id, 'synthetic.nfreplay.jsonl.gz'); await client.close(id)
    expect(() => client.status(id)).toThrow('unavailable')
    const calls = request.mock.calls.filter(([method]) => ['scenario.step', 'scenario.apply'].includes(method))
    const params = calls.map(([, p]) => p as Record<string, unknown>)
    expect(params.map(p => p.expectedRevision)).toEqual([0, 1])
    expect(new Set(params.map(p => p.opId)).size).toBe(2)
    for (const p of params) expect(p.opId).toMatch(/^[a-f0-9-]{36}$/)
    for (const method of ['observe', 'cancel', 'export', 'close']) {
      const p = request.mock.calls.find(([m]) => m === `scenario.${method}`)![1] as object
      expect(p).not.toHaveProperty('opId'); expect(p).not.toHaveProperty('expectedRevision')
    }
  })
  it.each(['scenario.step', 'scenario.apply'])('retries %s timeout/busy with EXACTLY the same opId and payload', async method => {
    const { client, request } = harness(), id = (await client.open(input)).sourceId
    request.mockRejectedValueOnce(new HostError('ENGINE_TIMEOUT', 'timeout'))
      .mockRejectedValueOnce(new HostError(-32002, 'SESSION_BUSY', { code: 'SESSION_BUSY' }))
    if (method === 'scenario.step') await client.step(id, { ticks: 2 })
    else await client.apply(id, { owner: 'red', commands: [] })
    const calls = request.mock.calls.filter(([m]) => m === method)
    expect(calls).toHaveLength(3)
    expect(calls[0]).toEqual(calls[1]); expect(calls[1]).toEqual(calls[2])
    expect(client.status(id)).toMatchObject({ revision: 1, pending: null })
  })
  it('retains an uncertain operation across bounded retries and blocks new intent until explicit retry', async () => {
    const { client, request } = harness(), id = (await client.open(input)).sourceId
    for (let i = 0; i < 4; i++) request.mockRejectedValueOnce(new HostError('ENGINE_TIMEOUT', 'timeout'))
    await expect(client.step(id, { ticks: 2 })).rejects.toMatchObject({ code: 'ENGINE_TIMEOUT' })
    const op = client.status(id).pending
    expect(op?.method).toBe('scenario.step')
    await expect(client.apply(id, { owner: 'red', commands: [] })).rejects.toMatchObject({ code: 'OPERATION_PENDING' })
    await client.retry(id)
    expect((request.mock.calls.at(-1)![1] as Record<string, unknown>).opId).toBe(op!.opId)
    expect(client.status(id).pending).toBeNull()
  })
  it('recovers revision and missing history on mismatch, never silently resubmitting the stale intent', async () => {
    const { client, request } = harness(), id = (await client.open(input)).sourceId
    request.mockRejectedValueOnce(fault(0))
    await expect(client.step(id)).rejects.toMatchObject({ code: -32001 })
    expect(client.status(id)).toMatchObject({ tick: 2, revision: 2, pending: null })
    expect(request.mock.calls.filter(([m]) => m === 'scenario.step')).toHaveLength(1)
    expect(request.mock.calls.at(-1)).toEqual(['scenario.frames', { sessionId: opened.sessionId, fromTick: 1, toTick: 2 }])
    expect(await client.frame(id, 2)).toEqual(stepped.frames[1])
    await client.apply(id, { owner: 'red', commands: [] })
    expect(request.mock.calls.at(-1)![1]).toMatchObject({ expectedRevision: 2 })
  })
  it('fills a missing frame AND record with scenario.frames without dropping supplied ticks', async () => {
    const { client, request } = harness(), id = (await client.open(input)).sourceId
    request.mockImplementationOnce(async (_m, p) => ({ ...structuredClone(stepped), opId: (p as { opId: string }).opId,
      revision: 1, frames: [stepped.frames[1]], records: [stepped.records[1]] }))
    await client.step(id, { ticks: 2 })
    expect(request.mock.calls.at(-1)).toEqual(['scenario.frames', { sessionId: opened.sessionId, fromTick: 1, toTick: 1 }])
    expect(await client.frames(id, 0, 2)).toEqual(ranged)
  })
  it('shares concurrent gap reads and does not replay a committed operation after a gap-fetch failure', async () => {
    const { client, request } = harness(), id = (await client.open(input)).sourceId
    request.mockImplementationOnce(async (_m, p) => ({ ...structuredClone(stepped), opId: (p as { opId: string }).opId,
      revision: 1, frames: [stepped.frames[1]], records: [stepped.records[1]] }))
    request.mockRejectedValueOnce(new HostError(-32002, 'SESSION_BUSY', { code: 'SESSION_BUSY' }))
    await expect(client.step(id, { ticks: 2 })).rejects.toMatchObject({ code: -32002 })
    expect(client.status(id)).toMatchObject({ revision: 1, tick: 2, pending: null })
    let finish!: (value: unknown) => void
    request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const frame = client.frame(id, 2), record = client.record(id, 2), entity = client.entity(id, 'r1', 2)
    finish({ frames: stepped.frames, records: stepped.records })
    expect(await frame).toEqual(stepped.frames[1]); expect(await record).toEqual(stepped.records[1])
    expect(await entity).toEqual(opened.manifest.entities[0])
    expect(request.mock.calls.filter(([m]) => m === 'scenario.step')).toHaveLength(1)
    expect(request.mock.calls.filter(([m]) => m === 'scenario.frames')).toHaveLength(2)
  })
  it('blocks concurrent mutations but permits cancel/observe during an outstanding step', async () => {
    const { client, request } = harness(), id = (await client.open(input)).sourceId
    let finish!: (value: unknown) => void
    let params!: { opId: string }
    request.mockImplementationOnce((_m, p) => new Promise(resolve => { finish = resolve; params = p as { opId: string } }))
    const pending = client.step(id, { ticks: 2 })
    await expect(client.apply(id, { owner: 'red', commands: [] })).rejects.toMatchObject({ code: 'SESSION_BUSY' })
    await client.cancel(id); await client.observe(id, 'red')
    finish({ ...stepped, opId: params.opId, revision: 1, completed: false, stopReason: 'CANCELED' })
    expect(await pending).toMatchObject({ tick: 2, stopReason: 'CANCELED', completed: false })
    expect(request.mock.calls.filter(([m]) => m === 'scenario.apply')).toHaveLength(0)
  })
  it('lets the existing quit drain wait accepted exports before disposing the shared process', async () => {
    const { client, request } = harness(), id = (await client.open(input)).sourceId
    let finish!: (value: unknown) => void
    request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const exported = client.export(id, 'synthetic.nfreplay.jsonl.gz')
    let settled = false
    const drained = client.queue.then(() => { settled = true })
    await Promise.resolve(); expect(settled).toBe(false)
    finish({ bytes: 100, ticks: 2, finalHash: stepped.frames[1]!.hash })
    await exported; await drained; expect(settled).toBe(true)
  })
  it('preserves completed:false at a boundary; does not automatically run the remaining ticks', async () => {
    const { client, request } = harness(), id = (await client.open(input)).sourceId
    request.mockImplementationOnce(async (_m, p) => ({ ...structuredClone(stepped), opId: (p as { opId: string }).opId,
      revision: 1, completed: false, stopReason: 'BUDGET' }))
    expect(await client.step(id, { ticks: 30 })).toMatchObject({ tick: 2, completed: false, stopReason: 'BUDGET' })
    expect(request.mock.calls.filter(([m]) => m === 'scenario.step')).toHaveLength(1)
    expect(await client.record(id, 2)).toEqual(stepped.records[1])
    expect(client.status(id).stopped).toBe(false)
  })
  it('stops at RECORD_BUDGET without discarding a tick; reads/observe/export/close remain available', async () => {
    const { client, request } = harness(), id = (await client.open(input)).sourceId
    request.mockImplementationOnce(async (_m, p) => ({ ...structuredClone(stepped), opId: (p as { opId: string }).opId,
      revision: 1, completed: false, stopReason: 'RECORD_BUDGET', recordBudgetBytes: stepped.recordBytes }))
    await client.step(id, { ticks: 30 })
    expect(client.status(id).stopped).toBe(true)
    await expect(client.step(id)).rejects.toMatchObject({ code: 'RECORD_BUDGET_EXHAUSTED' })
    await expect(client.apply(id, { owner: 'red', commands: [] })).rejects.toMatchObject({ code: 'RECORD_BUDGET_EXHAUSTED' })
    expect(await client.frames(id, 0, 2)).toEqual(ranged)
    await client.observe(id, 'red'); await client.export(id, 'synthetic.nfreplay.jsonl.gz'); await client.close(id)
  })
  it('does not mark a too-large rejected apply as exhausted or advance revision', async () => {
    const { client, request } = harness(), id = (await client.open(input)).sourceId
    request.mockRejectedValueOnce(new HostError(-32003, 'RECORD_BUDGET_EXHAUSTED', {
      code: 'RECORD_BUDGET_EXHAUSTED', details: { recordBytes: 100, recordBudgetBytes: 200, requiredBytes: 101 },
    }))
    await expect(client.apply(id, { owner: 'red', commands: [] })).rejects.toMatchObject({ code: -32003 })
    expect(client.status(id)).toMatchObject({ revision: 0, stopped: false })
    await client.apply(id, { owner: 'red', commands: [] })
    const calls = request.mock.calls.filter(([m]) => m === 'scenario.apply')
    expect(calls[0]![1]).not.toHaveProperty('opId', (calls[1]![1] as { opId: string }).opId)
  })
  it('surfaces SESSION_BUSY without retrying a fresh rejected request', async () => {
    const { client, request } = harness(), id = (await client.open(input)).sourceId
    request.mockRejectedValueOnce(new HostError(-32002, 'SESSION_BUSY', { code: 'SESSION_BUSY' }))
    await expect(client.step(id)).rejects.toMatchObject({ code: -32002 })
    expect(request).toHaveBeenCalledTimes(2)
    expect(client.status(id)).toMatchObject({ revision: 0, pending: null })
  })
  it('does not accept renderer-controlled revision/opId or ambiguous apply inputs', async () => {
    const { client, request } = harness(), id = (await client.open(input)).sourceId
    expect(() => client.step(id, { opId: randomUUID() } as never)).toThrow()
    expect(() => client.apply(id, { owner: 'red', commands: [], source: {} } as never)).toThrow()
    expect(request).toHaveBeenCalledTimes(1)
  })
})
