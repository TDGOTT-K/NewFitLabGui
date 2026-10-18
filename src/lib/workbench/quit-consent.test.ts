import { createRequire } from 'node:module'
import { describe, expect, it, vi } from 'vitest'
const require = createRequire(import.meta.url)
const { createDraftCloseGuard } = require('../../../desktop/draft-close.cjs')

function harness() {
  const handlers = new Map<string, (event: object, value?: unknown) => void>()
  const events = new Map<string, (event: { preventDefault(): void }) => void>()
  const send = vi.fn(), closed = vi.fn(), sender = {}
  const win = { webContents: { send, isDestroyed: () => false,
    on: (name: string, handler: (event: { preventDefault(): void }) => void) => events.set(name, handler) }, isDestroyed: () => false,
    on: (name: string, handler: (event: { preventDefault(): void }) => void) => events.set(name, handler),
    close: () => { const preventDefault = vi.fn(); events.get('close')!({ preventDefault }); if (!preventDefault.mock.calls.length) closed() } }
  const guard = createDraftCloseGuard({ ipcMain: { on: (name: string, handler: (event: object, value?: unknown) => void) => handlers.set(name, handler) },
    windows: new Set([win]), isTrusted: (event: { sender: object; trusted: boolean }) => event.sender === sender && event.trusted,
    fromSender: () => win })
  guard.attach(win)
  const event = { sender, trusted: true }
  const ready = () => handlers.get('fitlab:draft-close-ready')!(event)
  const reply = (value: unknown, trusted = true) => handlers.get('fitlab:draft-close-reply')!({ sender, trusted }, value)
  const request = () => send.mock.calls.at(-1)![1] as { id: string; kind: string }
  return { guard, win, ready, reply, request, send, closed, events }
}
describe('fixed trusted renderer draft consent before native close', () => {
  it('waits for renderer readiness, rejects foreign/stale replies, and cancels without closing', () => {
    const h = harness(); h.win.close(); expect(h.send).not.toHaveBeenCalled(); expect(h.closed).not.toHaveBeenCalled()
    h.ready(); const first = h.request()
    expect(first.kind).toBe('close')
    h.reply({ id: first.id, approved: true }, false)
    h.reply({ id: 'stale', approved: true })
    expect(h.closed).not.toHaveBeenCalled()
    h.reply({ id: first.id, approved: false }); expect(h.closed).not.toHaveBeenCalled()
    h.win.close(); expect(h.request().id).not.toBe(first.id)
  })
  it('consumes one approval and does not override another editor beforeunload veto', () => {
    const h = harness(); h.ready(); h.win.close(); const first = h.request()
    h.reply({ id: first.id, approved: true }); expect(h.closed).toHaveBeenCalledTimes(1)
    h.events.get('will-prevent-unload')!({ preventDefault: () => { throw new Error('must not bypass Character veto') } })
    expect(h.send).toHaveBeenLastCalledWith('fitlab:draft-close-cancelled', first.id)
    h.win.close(); expect(h.request().id).not.toBe(first.id)
    h.reply({ id: first.id, approved: true }); expect(h.closed).toHaveBeenCalledTimes(1)
  })
  it('routes app quit through the same approval without performing writer ownership or queue flushing', () => {
    const h = harness(); h.ready(); h.guard.requestQuit()
    expect(h.request().kind).toBe('quit'); expect(h.closed).not.toHaveBeenCalled()
    h.reply({ id: h.request().id, approved: true }); expect(h.closed).toHaveBeenCalledTimes(1)
  })
  it('does not replay a consumed reply or replace an outstanding close request on a second quit', () => {
    const h = harness(); h.ready(); h.win.close(); const first = h.request()
    h.guard.requestQuit(); expect(h.request()).toEqual(first)
    h.reply({ id: first.id, approved: true }); h.reply({ id: first.id, approved: true })
    expect(h.closed).toHaveBeenCalledTimes(1)
    h.win.close(); expect(h.closed).toHaveBeenCalledTimes(1)
    expect(h.request().id).not.toBe(first.id)
  })
  it('invalidates old renderer consent on main-frame reload and waits for new readiness', () => {
    const h = harness(); h.ready(); h.win.close(); const first = h.request()
    const navigate = h.events.get('did-start-navigation') as unknown as (...args: unknown[]) => void
    navigate({}, 'http://127.0.0.1:5310', false, true)
    h.reply({ id: first.id, approved: true }); expect(h.closed).not.toHaveBeenCalled()
    h.ready(); const current = h.request()
    expect(current.id).not.toBe(first.id)
    h.reply({ id: first.id, approved: true }); expect(h.closed).not.toHaveBeenCalled()
    h.reply({ id: current.id, approved: true }); expect(h.closed).toHaveBeenCalledTimes(1)
  })
})
