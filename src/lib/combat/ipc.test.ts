import { describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
import { EventEmitter } from 'node:events'
import { HostCombatClient } from '../../../desktop/host-combat-client.cjs'
import { input as decodeInput } from '../../../desktop/combat-contract.cjs'
import inputFixture from '../../../tests/fixtures/combat-replay-v1/rifter.request.json'
import opened from '../../../tests/fixtures/combat-replay-v1/rifter.response.json'
import errors from '../../../tests/fixtures/combat-replay-v1/errors.json'

const require = createRequire(import.meta.url)
const { registerCombatIpc, combatFailure } = require('../../../desktop/combat-ipc.cjs')
const input = decodeInput(inputFixture)
const sender = () => Object.assign(new EventEmitter(), { isDestroyed: () => false })
function harness() {
  const request = vi.fn(async (method: string): Promise<unknown> => method === 'scenario.open' ? opened : {})
  const client = new HostCombatClient({ request })
  const ipc = { handle: vi.fn() }, openFile = vi.fn(), saveFile = vi.fn()
  registerCombatIpc(ipc, client, (event: { trusted: boolean }) => event.trusted, { openFile, saveFile })
  expect(ipc.handle.mock.calls[0]![0]).toBe('fitlab:combat')
  const invoke = ipc.handle.mock.calls[0]![1], event = { trusted: true, sender: sender() }
  return { client, request, invoke, event, openFile, saveFile }
}
describe('combat secure main IPC', () => {
  it('denies untrusted callers, arbitrary operations, foreign sources and file paths', async () => {
    const h = harness()
    expect(await h.invoke({ ...h.event, trusted: false }, 'open', { input })).toMatchObject({ ok: false, error: { code: 'IPC_DENIED' } })
    expect(await h.invoke(h.event, 'toString')).toMatchObject({ ok: false, error: { code: 'IPC_DENIED' } })
    expect(h.request).not.toHaveBeenCalled()
    const result = await h.invoke(h.event, 'open', { input }), sourceId = result.result.sourceId
    expect(result.ok).toBe(true)
    expect(await h.invoke({ trusted: true, sender: sender() }, 'frame', { sourceId, tick: 0 })).toMatchObject({ error: { code: 'IPC_DENIED' } })
    expect(await h.invoke(h.event, 'export', { sourceId, path: 'C:/private/saves/overwrite' })).toMatchObject({ error: { code: 'COMBAT_SCHEMA' } })
    expect(await h.invoke(h.event, 'openReplay', { path: 'C:/private/saves/read' })).toMatchObject({ error: { code: 'COMBAT_SCHEMA' } })
    expect(await h.invoke(h.event, 'step', { sourceId, options: { expectedRevision: 0 } })).toMatchObject({ error: { code: 'COMBAT_SCHEMA' } })
    expect(h.saveFile).not.toHaveBeenCalled(); expect(h.openFile).not.toHaveBeenCalled()
    expect(h.request).toHaveBeenCalledTimes(1)
    expect(await h.invoke(h.event, 'manifest', { sourceId })).toEqual({ ok: true, result: opened.manifest })
  })
  it('uses native consent for export/open; cancellation does no Host/file operation', async () => {
    const h = harness(), sourceId = (await h.invoke(h.event, 'open', { input })).result.sourceId
    h.openFile.mockResolvedValueOnce(null); h.saveFile.mockResolvedValueOnce(null)
    expect(await h.invoke(h.event, 'openReplay')).toEqual({ ok: true, result: null })
    expect(await h.invoke(h.event, 'export', { sourceId })).toEqual({ ok: true, result: null })
    expect(h.request).toHaveBeenCalledTimes(1)
    h.saveFile.mockResolvedValueOnce('C:/synthetic.nfreplay.jsonl.gz')
    h.request.mockResolvedValueOnce({ bytes: 10, ticks: 0, finalHash: opened.frame.hash })
    expect(await h.invoke(h.event, 'export', { sourceId })).toMatchObject({ ok: true, result: { bytes: 10 } })
    expect(h.request).toHaveBeenLastCalledWith('scenario.export', { sessionId: opened.sessionId, path: 'C:/synthetic.nfreplay.jsonl.gz' })
  })
  it('bounds sources and closes owned sessions when their renderer is destroyed', async () => {
    const h = harness(), ids: string[] = []
    for (let i = 0; i < 8; i++) ids.push((await h.invoke(h.event, 'open', { input })).result.sourceId)
    expect(await h.invoke(h.event, 'open', { input })).toMatchObject({ error: { code: 'SOURCE_LIMIT' } })
    h.event.sender.emit('destroyed')
    await vi.waitFor(() => { for (const id of ids) expect(() => h.client.status(id)).toThrow('unavailable') })
    expect(h.request.mock.calls.filter(([m]) => m === 'scenario.close')).toHaveLength(8)
  })
  it('preserves actionable revision/budget codes and only allowlisted numeric details', () => {
    const error = errors[0]!.error
    const diagnostic = 'C:/private/engine: secret stderr'
    expect(combatFailure({ ...error, message: diagnostic,
      data: { ...error.data, path: diagnostic, details: { ...error.data!.details, diagnostic } } })).toEqual({
      code: 'REVISION_MISMATCH', message: 'Session changed. History recovered; review before submitting another operation.',
      details: { revision: 2, tick: 2 },
    })
    expect(combatFailure({ code: -32010, message: diagnostic, data: { code: 'EXPORT_FAILED', details: diagnostic } })).toEqual({
      code: 'EXPORT_FAILED', message: 'Cannot export replay.',
    })
    expect(combatFailure({ code: 'not-allowlisted', message: diagnostic })).toEqual({ code: 'COMBAT_FAILURE', message: 'Combat operation failed.' })
  })
  it('exposes only fixed preload calls while keeping Electron sandbox settings unchanged', () => {
    const { readFileSync } = require('node:fs')
    const main = readFileSync(new URL('../../../desktop/main.cjs', import.meta.url), 'utf8')
    const preload = readFileSync(new URL('../../../desktop/preload.cjs', import.meta.url), 'utf8')
    for (const property of ['contextIsolation: true', 'sandbox: true', 'nodeIntegration: false']) expect(main).toContain(property)
    const exposed: Record<string, Record<string, (...args: unknown[]) => unknown>> = {}, invoke = vi.fn()
    const fakeRequire = (module: string) => {
      expect(module).toBe('electron')
      return { contextBridge: { exposeInMainWorld: (name: string, api: typeof exposed[string]) => { exposed[name] = api } },
        ipcRenderer: { invoke, send: vi.fn() } }
    }
    new Function('require', preload)(fakeRequire)
    const combat = exposed.fitlabCombat!
    expect(Object.keys(combat)).toEqual(['open', 'step', 'apply', 'retry', 'observe', 'frames', 'cancel', 'export',
      'close', 'openReplay', 'status', 'manifest', 'frame', 'record', 'entity'])
    combat.step!('source', { ticks: 2 })
    expect(invoke).toHaveBeenLastCalledWith('fitlab:combat', 'step', { sourceId: 'source', options: { ticks: 2 } })
    combat.export!('source', 'ignored-renderer-path')
    expect(invoke).toHaveBeenLastCalledWith('fitlab:combat', 'export', { sourceId: 'source' })
    combat.openReplay!('ignored-renderer-path')
    expect(invoke).toHaveBeenLastCalledWith('fitlab:combat', 'openReplay', {})
  })
})
