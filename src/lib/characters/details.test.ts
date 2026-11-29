import { describe, expect, it } from 'vitest'
import type { CatalogClient } from '../catalog/types'
import type { TypeDescription } from '../engine/catalog-contract'
import { SkillDetailsController, restoreSkillDetailsFocus, type SkillDetailsRequest, type SkillDetailsState } from './details'
import { HostCatalogAdapter } from '../catalog/host'
import type { HostBridge } from '../engine/host-contract'

// Synthetic isolated controls, not successful real-Host description evidence.
const text = (description: Record<string, string> | null = { en: 'Source <b>text</b>\nline' }): TypeDescription => ({
  schemaVersion: 'type-description-v1', engineVersion: 'synthetic-test', dataBuild: 1, dataSourceSha256: 'a'.repeat(64),
  typeId: 3300, source: 'official-sde:types.description', textFormat: 'eve-markup', description,
})
const received = (value = text()) => ({ status: 'available' as const, value })
function client(description?: CatalogClient['description']): CatalogClient {
  const forbidden = async (): Promise<never> => { throw new Error('Details must not read other capabilities') }
  return { source: 'engine', description, search: forbidden, type: forbidden, charges: forbidden, rack: forbidden, requirements: forbidden }
}
function target(source = client(), typeId = 3300): SkillDetailsRequest {
  return { client: source, skill: { typeId, name: 'Synthetic skill', englishName: 'Synthetic skill' }, origin: {} as HTMLElement }
}
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail })
  return { promise, resolve, reject }
}
function setup() {
  const states: (SkillDetailsState | null)[] = []
  return { states, controller: new SkillDetailsController(state => states.push(state)) }
}

describe('character skill-name details modal read ownership', () => {
  it('publishes immediate loading/context and only the existing description capability with bound receiver', async () => {
    const { controller, states } = setup(), pending = deferred<ReturnType<typeof received>>()
    let receiver: unknown, identity: unknown
    const source = client(function (this: CatalogClient, id) { receiver = this; identity = id; return pending.promise }), request = target(source)
    const read = controller.open(request)
    expect(states).toEqual([{ request, reading: null }])
    expect(receiver).toBe(source); expect(identity).toBe(3300)
    pending.resolve(received()); await read
    expect(states.at(-1)).toEqual({ request, reading: { status: 'received', value: text() } })
  })
  it('suppresses both late completion and late error after close', async () => {
    for (const result of [received(), { status: 'unavailable' as const, reason: 'private diagnostic' }]) {
      const { controller, states } = setup(), pending = deferred<typeof result>(), request = target(client(() => pending.promise))
      const read = controller.open(request); controller.close(request)
      pending.resolve(result); await read
      expect(states).toEqual([{ request, reading: null }, null])
      expect(controller.current).toBeNull()
    }
    const { controller, states } = setup(), pending = deferred<ReturnType<typeof received>>(), request = target(client(() => pending.promise))
    const read = controller.open(request); controller.close(request)
    pending.reject(new Error('closed private failure')); await read
    expect(states).toEqual([{ request, reading: null }, null])
  })
  it('keeps a new skill/client owner when the old response completes out of order', async () => {
    const { controller, states } = setup(), slow = deferred<ReturnType<typeof received>>()
    const old = target(client(() => slow.promise)), current = target(client(async () => received({ ...text(), typeId: 3311 })), 3311)
    const read = controller.open(old); await controller.open(current)
    controller.close(old); slow.resolve(received()); await read
    expect(controller.current).toBe(current)
    expect(states.at(-1)).toMatchObject({ request: current, reading: { status: 'received', value: { typeId: 3311 } } })
  })
  it('treats close/reopen of the same request object as a new lifetime and performs a fresh read', async () => {
    const { controller, states } = setup(), slow = deferred<ReturnType<typeof received>>()
    let calls = 0
    const request = target(client(() => ++calls === 1 ? slow.promise : Promise.resolve(received(text({ en: 'reopened' })))))
    const first = controller.open(request); controller.close(request); await controller.open(request)
    slow.resolve(received()); await first
    expect(calls).toBe(2)
    expect(states.at(-1)).toMatchObject({ reading: { value: { description: { en: 'reopened' } } } })
  })
  it('retries failed reads on reentry without exposing exception text or mutating selected context', async () => {
    const { controller, states } = setup(); let calls = 0
    const request = target(client(async () => { if (++calls === 1) throw new Error('private-path-secret'); return received() }))
    const before = { ...request.skill }
    await controller.open(request)
    expect(states.at(-1)).toMatchObject({ reading: { status: 'unavailable', value: null, diagnostic: { key: 'itemInfo.diagnosticReadFailed' } } })
    controller.close(request); await controller.open(request)
    expect(calls).toBe(2); expect(states.at(-1)?.reading?.status).toBe('received')
    expect(request.skill).toEqual(before)
    expect(JSON.stringify(states)).not.toContain('private-path-secret')
  })
  it('keeps absent capability, unavailable reply and wrong-type reply unavailable without fallback lookups', async () => {
    for (const source of [client(), client(async () => ({ status: 'unavailable', reason: 'unconnected' })),
      client(async () => received({ ...text(), typeId: 3311 }))]) {
      const { controller, states } = setup(), request = target(source)
      await controller.open(request)
      expect(states.at(-1)).toEqual({ request, reading: { status: 'unavailable', value: null } })
    }
  })
  it('preserves absent, empty, missing-language and inert raw-markup source distinctions', async () => {
    const descriptions: (Record<string, string> | null)[] = [null, {}, { en: '' }, { ja: 'source-ja' }, { en: '<br>source &amp;\ntext' }]
    for (const description of descriptions) {
      const { controller, states } = setup(), value = text(description)
      await controller.open(target(client(async () => received(value))))
      expect(states.at(-1)?.reading).toEqual({ status: 'received', value })
    }
  })
  it('contains a denied optional-capability getter as an honest read failure', async () => {
    const { controller, states } = setup(), source = client()
    Object.defineProperty(source, 'description', { get() { throw new Error('private getter') } })
    await controller.open(target(source))
    expect(states.at(-1)).toMatchObject({ reading: { status: 'unavailable', diagnostic: { key: 'itemInfo.diagnosticReadFailed' } } })
  })
  it('uses the existing Host adapter schema/identity admission; no second transport or DTO', async () => {
    const { controller, states } = setup(), sent: unknown[] = []
    let raw: unknown = text()
    const unused = async (): Promise<never> => { throw new Error('Unexpected Host call') }
    const bridge: HostBridge = { engineInfo: unused, searchCatalog: unused, catalogType: unused, catalogCharges: unused, evaluateFit: unused,
      catalogDescription: async params => { sent.push(params); return { ok: true, result: raw } } }
    const request = target(new HostCatalogAdapter(bridge))
    await controller.open(request)
    expect(states.at(-1)?.reading?.status).toBe('received')
    expect(sent).toEqual([{ schemaVersion: 'type-description-v1', typeId: 3300 }])
    for (const invalid of [{ ...text(), typeId: 3311 }, { ...text(), textFormat: 'html' }, { ...text(), bonusTotal: 0 }]) {
      raw = invalid; await controller.open(request)
      expect(states.at(-1)).toMatchObject({ reading: { status: 'unavailable', diagnostic: { key: 'itemInfo.diagnosticEngineInvalid' } } })
    }
  })
})

describe('skill details safe focus restoration', () => {
  function fixture() {
    let focused = 0
    const origin = { isConnected: true, checkVisibility: () => true, focus: (_options: unknown) => { focused++ } }
    const body = {}, close = {}, other = {}, panel = { contains: (element: unknown) => element === close }
    const page = { activeElement: body as unknown, body, querySelector: (_selector: string): unknown => null }
    const restore = () => restoreSkillDetailsFocus(origin as HTMLElement, panel as HTMLDialogElement, page as Document)
    return { origin, page, close, other, restore, focused: () => focused }
  }
  it('restores to the connected visible origin after native body/close/origin focus restoration', () => {
    const fixture1 = fixture()
    for (const active of [fixture1.page.body, fixture1.close, fixture1.origin, null]) {
      fixture1.page.activeElement = active; fixture1.restore()
    }
    expect(fixture1.focused()).toBe(4)
  })
  it('never steals an unrelated control/new modal focus or focuses a hidden/disconnected owner', () => {
    const value = fixture()
    value.page.activeElement = value.other; value.restore()
    value.page.activeElement = value.page.body; value.page.querySelector = () => ({}); value.restore()
    value.page.querySelector = () => null; value.origin.isConnected = false; value.restore()
    value.origin.isConnected = true; value.origin.checkVisibility = () => false; value.restore()
    expect(value.focused()).toBe(0)
  })
})
