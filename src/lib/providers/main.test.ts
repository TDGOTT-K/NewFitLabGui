import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const { MarketProvider, MARKET_URL, CONSENT, ssoStatus } = require('../../../desktop/providers.cjs')
const { registerProviderIpc } = require('../../../desktop/provider-ipc.cjs')
const stamp = Date.parse('2026-01-01T00:00:00Z')
const body = JSON.stringify([{ type_id: 587, average_price: 1234.5 }, { type_id: 588, adjusted_price: 42 }, { type_id: 589, average_price: 0 }])
const response = () => new Response(body, { headers: { Date: new Date(stamp).toUTCString(), Expires: new Date(stamp + 3600000).toUTCString() } })

describe('main-only market provider', () => {
  it('does not contact any provider without exact main-only consent', async () => {
    const fetchImpl = vi.fn()
    for (const consent of [undefined, '', 'true', 'https://example.test']) {
      const provider = new MarketProvider({ consent, fetchImpl })
      expect(await provider.quote(587)).toMatchObject({ status: 'disconnected', value: null,
        source: { provider: 'ESI Tranquility', fetchedAt: null, cacheState: 'disconnected', reason: 'CONSENT_REQUIRED' } })
    }
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('preserves exact unit quotes, missing and genuine zero, with fixed provenance and shared cache', async () => {
    const fetchImpl = vi.fn(async () => response())
    const provider = new MarketProvider({ consent: CONSENT, fetchImpl, now: () => stamp })
    const [q, missing] = await Promise.all([provider.quote(587), provider.quote(588)])
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(fetchImpl.mock.calls[0]).toEqual([MARKET_URL, expect.objectContaining({ redirect: 'error', credentials: 'omit', signal: expect.any(AbortSignal) })])
    expect(q).toEqual({ typeId: 587, status: 'available', value: 1234.5, source: {
      provider: 'ESI Tranquility', url: MARKET_URL, currency: 'ISK', priceKind: 'average_price',
      fetchedAt: new Date(stamp).toISOString(), providerDate: new Date(stamp).toISOString(),
      expiresAt: new Date(stamp + 3600000).toISOString(), contentSha256: createHash('sha256').update(body).digest('hex'), cacheState: 'fresh', reason: null } })
    expect(missing).toMatchObject({ status: 'missing', value: null, source: { cacheState: 'fresh' } })
    expect(await provider.quote(999)).toMatchObject({ status: 'missing', value: null, source: { cacheState: 'cached' } })
    expect(await provider.quote(589)).toMatchObject({ status: 'available', value: 0 })
    q.source.provider = 'tampered'
    expect((await provider.quote(587)).source.provider).toBe('ESI Tranquility')
  })

  it('retains stale quotes and original timestamps/hash on failure, backs off, then recovers', async () => {
    let now = stamp
    const fetchImpl = vi.fn().mockResolvedValueOnce(response()).mockRejectedValueOnce(new Error('private credential diagnostic'))
      .mockResolvedValueOnce(response())
    const provider = new MarketProvider({ consent: CONSENT, fetchImpl, now: () => now })
    const first = await provider.quote(587)
    now += 3600000
    const stale = await provider.quote(587)
    expect(stale).toMatchObject({ status: 'available', value: 1234.5, source: { fetchedAt: first.source.fetchedAt,
      contentSha256: first.source.contentSha256, cacheState: 'stale', reason: 'PROVIDER_UNAVAILABLE' } })
    expect(JSON.stringify(stale)).not.toContain('private')
    expect(await provider.quote(588)).toMatchObject({ status: 'missing', value: null, source: { cacheState: 'stale' } })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    now += 30000
    await provider.quote(587)
    expect(fetchImpl).toHaveBeenCalledTimes(3)
  })

  it('respects provider expiry earlier than one hour', async () => {
    let now = stamp
    const fetchImpl = vi.fn(async () => new Response(body, { headers: { Expires: new Date(stamp + 40000).toUTCString() } }))
    const provider = new MarketProvider({ consent: CONSENT, fetchImpl, now: () => now })
    await provider.quote(587)
    now += 40000
    await provider.quote(587)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it.each([
    '{}', 'null', '[null]', '[1]', '[{"type_id":0}]', '[{"type_id":true}]',
    '[{"type_id":1,"average_price":-1}]', '[{"type_id":1,"average_price":"0"}]',
    '[{"type_id":1,"average_price":1e400}]', '[{"type_id":1},{"type_id":1}]', 'bad json',
  ])('rejects malformed provider response without creating quotes: %s', async raw => {
    const provider = new MarketProvider({ consent: CONSENT, fetchImpl: async () => new Response(raw), now: () => stamp })
    expect(await provider.quote(587)).toMatchObject({ status: 'unavailable', value: null,
      source: { fetchedAt: null, contentSha256: null, reason: 'INVALID_RESPONSE' } })
  })

  it('bounds declared and streaming response sizes, and sanitizes HTTP/network failures', async () => {
    const oversized = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(8 * 1024 * 1024 + 1)); controller.close() } })
    for (const result of [new Response(body, { headers: { 'Content-Length': '8388609' } }), new Response(oversized),
      new Response('secret body', { status: 503 }), new Response(null)]) {
      const provider = new MarketProvider({ consent: CONSENT, fetchImpl: async () => result })
      const q = await provider.quote(587)
      expect(q.status).toBe('unavailable')
      expect(q.value).toBeNull()
      expect(JSON.stringify(q)).not.toContain('secret')
    }
    const fetchImpl = vi.fn().mockRejectedValue(new Error('secret network error'))
    const provider = new MarketProvider({ consent: CONSENT, fetchImpl, now: () => stamp })
    expect(await provider.quote(587)).toMatchObject({ value: null, source: { reason: 'PROVIDER_UNAVAILABLE' } })
    await provider.quote(587)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('aborts timed-out fetches and does not manufacture a zero', async () => {
    const provider = new MarketProvider({ consent: CONSENT, timeoutMs: 5,
      fetchImpl: (_url: string, options: { signal: AbortSignal }) => new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(new Error('sensitive timeout')), { once: true })
      }) })
    expect(await provider.quote(587)).toMatchObject({ status: 'unavailable', value: null, source: { reason: 'PROVIDER_UNAVAILABLE' } })
  })

  it('an invalid refresh never overwrites a previously valid snapshot', async () => {
    let now = stamp
    const provider = new MarketProvider({ consent: CONSENT, now: () => now,
      fetchImpl: vi.fn().mockResolvedValueOnce(response()).mockResolvedValueOnce(new Response('[{"type_id":587,"average_price":-1}]')) })
    await provider.quote(587)
    now += 3600000
    expect(await provider.quote(587)).toMatchObject({ status: 'available', value: 1234.5, source: { cacheState: 'stale', reason: 'INVALID_RESPONSE' } })
  })
})

describe('provider IPC, preload and separate GUI storage', () => {
  it('denies untrusted frames, arbitrary methods and extra parameters before contacting the provider', async () => {
    const ipc = { handle: vi.fn() }, market = { quote: vi.fn(async () => ({ value: null })) }
    registerProviderIpc(ipc, market, (event: { trusted: boolean }) => event.trusted)
    const [channel, handler] = ipc.handle.mock.calls[0]!
    expect(channel).toBe('fitlab:providers')
    expect(await handler({ trusted: false }, 'marketQuote', { typeId: 587 })).toEqual({ ok: false, code: 'IPC_DENIED' })
    for (const method of ['beginLogin', 'token', '__proto__', 'toString', 'https://esi.evetech.net']) {
      expect(await handler({ trusted: true }, method)).toEqual({ ok: false, code: 'METHOD_DENIED' })
    }
    for (const params of [undefined, null, {}, [], { typeId: '587' }, { typeId: 0 }, { typeId: -1 },
      { typeId: NaN }, { typeId: Infinity }, { typeId: 1.5 }, { typeId: 587, url: MARKET_URL }, { typeId: 587, token: 'not-a-token' }]) {
      expect(await handler({ trusted: true }, 'marketQuote', params)).toEqual({ ok: false, code: 'INVALID_REQUEST' })
    }
    expect(market.quote).not.toHaveBeenCalled()
    expect(await handler({ trusted: true }, 'ssoStatus')).toEqual(ssoStatus())
    expect(ssoStatus()).toMatchObject({ status: 'disconnected', reason: 'REGISTRATION_REQUIRED', needsUserIssue: 36 })
    await handler({ trusted: true }, 'marketQuote', { typeId: 587 })
    expect(market.quote).toHaveBeenCalledWith(587)
    market.quote.mockRejectedValueOnce(new Error('private diagnostic'))
    expect(await handler({ trusted: true }, 'marketQuote', { typeId: 587 })).toEqual({ ok: false, code: 'PROVIDER_UNAVAILABLE' })
  })

  it('exposes only fixed status/quote operations, without token, URL or Node APIs', async () => {
    const exposed: Record<string, { ssoStatus(): Promise<unknown>; marketQuote(typeId: number): Promise<unknown> }> = {}
    const invoke = vi.fn(async () => undefined)
    runInNewContext(readFileSync(new URL('../../../desktop/preload.cjs', import.meta.url), 'utf8'), {
      require: (name: string) => {
        expect(name).toBe('electron')
        return { contextBridge: { exposeInMainWorld: (key: string, api: typeof exposed[string]) => { exposed[key] = api } }, ipcRenderer: { invoke, send: vi.fn() } }
      },
    })
    expect(Object.keys(exposed.fitlabProviders!)).toEqual(['ssoStatus', 'marketQuote'])
    await exposed.fitlabProviders!.ssoStatus()
    await exposed.fitlabProviders!.marketQuote(587)
    expect(invoke.mock.calls).toEqual([['fitlab:providers', 'ssoStatus'], ['fitlab:providers', 'marketQuote', { typeId: 587 }]])
  })

  it('configures only new GUI data/session directories, without probing or migrating legacy state', () => {
    const mkdirSync = vi.fn(), module = { exports: {} as { configureGuiStorage(app: unknown): void } }
    runInNewContext(readFileSync(new URL('../../../desktop/gui-storage.cjs', import.meta.url), 'utf8'), {
      module, require: (name: string) => name === 'node:fs' ? { mkdirSync } : require(name),
    })
    const app = { getPath: vi.fn(() => 'C:\\Fixture\\AppData'), setPath: vi.fn() }
    module.exports.configureGuiStorage(app)
    expect(app.getPath.mock.calls).toEqual([['appData']])
    expect(app.setPath.mock.calls).toEqual([
      ['userData', 'C:\\Fixture\\AppData\\newfitlab-gui'], ['sessionData', 'C:\\Fixture\\AppData\\newfitlab-gui'],
    ])
    expect(mkdirSync.mock.calls).toEqual([['C:\\Fixture\\AppData\\newfitlab-gui', { recursive: true }]])
    // The pre-#13 Electron default is derived from package.name. Both paths
    // must stay identical so existing GUI localStorage remains visible.
    const packageName = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')).name
    expect(app.setPath.mock.calls.every(call => call[1] === 'C:\\Fixture\\AppData\\' + packageName)).toBe(true)
    app.getPath.mockClear(); mkdirSync.mockClear()
    const configure = module.exports.configureGuiStorage as (app: unknown, root: string) => void
    configure(app, 'D:\\SyntheticFixture')
    expect(app.getPath).not.toHaveBeenCalled()
    expect(mkdirSync).toHaveBeenCalledWith('D:\\SyntheticFixture\\newfitlab-gui', { recursive: true })
    expect(() => configure(app, 'relative')).toThrow('must be absolute')
  })
})
