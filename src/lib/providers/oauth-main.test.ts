import { createRequire } from 'node:module'
import { createServer, request as httpRequest } from 'node:http'
import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
const require = createRequire(import.meta.url)
const { EveOAuth, CLIENT_ID, REDIRECT, SCOPE, TOKEN, VERIFY, REVOKE } = require('../../../desktop/eve-oauth.cjs')
const token = { access_token: 'synthetic-access', refresh_token: 'synthetic-refresh', token_type: 'Bearer', expires_in: 1200, scope: SCOPE }
const who = { CharacterID: 90000001, CharacterName: 'Synthetic Pilot', Scopes: SCOPE }
const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })
// Each login owns a new one-use server at the same fixed port. Do not reuse an
// HTTP pool socket belonging to a listener that the preceding test closed.
const callbackFetch = (url: string, options: RequestInit = {}) => fetch(url, { ...options, headers: { Connection: 'close' } })

describe('independent main OAuth using only synthetic SSO responses', () => {
  it('uses the approved registration, exact callback, S256 PKCE and fresh random state/verifier', async () => {
    const requests: { url: string; options: RequestInit }[] = [], authorizations: URL[] = []
    const fetchImpl = vi.fn(async (url: string, options: RequestInit) => {
      requests.push({ url, options }); return reply(url === TOKEN ? token : who)
    })
    const oauth = new EveOAuth({ fetchImpl, openExternal: async (url: string) => {
      const auth = new URL(url); authorizations.push(auth)
      expect(auth.origin + auth.pathname).toBe('https://login.eveonline.com/v2/oauth/authorize/')
      expect(auth.searchParams.get('client_id')).toBe(CLIENT_ID)
      expect(auth.searchParams.get('redirect_uri')).toBe(REDIRECT)
      expect(auth.searchParams.get('scope')).toBe(SCOPE)
      expect(auth.searchParams.get('code_challenge_method')).toBe('S256')
      expect(auth.searchParams.has('client_secret')).toBe(false)
      const response = await callbackFetch(`${REDIRECT}?code=synthetic-code&state=${auth.searchParams.get('state')}`)
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(await response.text()).not.toContain('synthetic-code')
    } })
    for (let i = 0; i < 2; i++) {
      expect(await oauth.login()).toMatchObject({ characterId: who.CharacterID, name: who.CharacterName, refreshToken: token.refresh_token })
      const exchange = requests[i * 2]!, params = new URLSearchParams(exchange.options.body as string)
      expect(exchange.url).toBe(TOKEN)
      expect(params.get('redirect_uri')).toBe(REDIRECT)
      expect(params.get('grant_type')).toBe('authorization_code')
      const verifier = params.get('code_verifier')!
      expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/)
      expect(createHash('sha256').update(verifier).digest('base64url')).toBe(authorizations[i]!.searchParams.get('code_challenge'))
      expect(exchange.options).toMatchObject({ redirect: 'error', credentials: 'omit' })
      expect(requests[i * 2 + 1]).toMatchObject({ url: VERIFY, options: { headers: { Authorization: `Bearer ${token.access_token}` } } })
    }
    expect(authorizations[0]!.searchParams.get('state')).not.toBe(authorizations[1]!.searchParams.get('state'))
    expect(authorizations[0]!.searchParams.get('code_challenge')).not.toBe(authorizations[1]!.searchParams.get('code_challenge'))
  })
  it('fails a busy fixed port without opening the browser or choosing another port', async () => {
    const server = createServer()
    await new Promise<void>(resolve => server.listen({ host: '127.0.0.1', port: 5207, exclusive: true }, resolve))
    const openExternal = vi.fn(), fetchImpl = vi.fn()
    try {
      const oauth = new EveOAuth({ openExternal, fetchImpl })
      await expect(oauth.login()).rejects.toThrow('PORT_BUSY')
      expect(openExternal).not.toHaveBeenCalled(); expect(fetchImpl).not.toHaveBeenCalled()
    } finally { await new Promise<void>(resolve => server.close(() => resolve())) }
  })
  it('rejects wrong path, method, state, duplicate state and UTF-8 state before a valid callback', async () => {
    const fetchImpl = vi.fn(async (url: string) => reply(url === TOKEN ? token : who))
    const oauth = new EveOAuth({ fetchImpl, openExternal: async (url: string) => {
      const state = new URL(url).searchParams.get('state')!
      for (const [target, options, status] of [
        ['http://127.0.0.1:5207/wrong?code=x&state=' + state, {}, 404],
        [REDIRECT + '?code=x&state=' + state, { method: 'POST' }, 404],
        [REDIRECT + '?code=x&state=wrong', {}, 400],
        [REDIRECT + '?code=x&state=' + state + '&state=' + state, {}, 400],
        [REDIRECT + '?code=x&state=' + encodeURIComponent('é'.repeat(43)), {}, 400],
      ] as const) {
        const res = await callbackFetch(target, options); expect(res.status).toBe(status); await res.text()
        expect(fetchImpl).not.toHaveBeenCalled()
      }
      // A URL parser would normalize this to the registered path; the listener
      // must still reject the actual unregistered request target.
      const normalizedPath = await new Promise<number | undefined>((resolve, reject) => {
        const request = httpRequest({ host: '127.0.0.1', port: 5207,
          path: `/api/eve/../eve/callback?code=x&state=${state}`, headers: { Connection: 'close' } }, response => {
          response.resume(); response.on('end', () => resolve(response.statusCode))
        })
        request.on('error', reject); request.end()
      })
      expect(normalizedPath).toBe(404)
      expect(fetchImpl).not.toHaveBeenCalled()
      await (await callbackFetch(`${REDIRECT}?code=synthetic-code&state=${state}`)).text()
    } })
    await oauth.login()
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })
  it('cancels provider denial, times out and cancels on shutdown without exchanging a code', async () => {
    const fetchImpl = vi.fn()
    const denied = new EveOAuth({ fetchImpl, openExternal: async (url: string) => {
      const state = new URL(url).searchParams.get('state')!
      await (await callbackFetch(`${REDIRECT}?error=private-diagnostic&state=${state}`)).text()
    } })
    await expect(denied.login()).rejects.toThrow('LOGIN_CANCELLED')
    const timeout = new EveOAuth({ fetchImpl, openExternal: async () => {}, loginTimeoutMs: 10 })
    await expect(timeout.login()).rejects.toThrow('LOGIN_TIMEOUT')
    const disposed = new EveOAuth({ fetchImpl, openExternal: async () => { disposed.dispose() } })
    await expect(disposed.login()).rejects.toThrow('LOGIN_CANCELLED')
    expect(fetchImpl).not.toHaveBeenCalled()
  })
  it('keeps one outstanding login and closes the fixed listener when browser opening fails', async () => {
    let opened!: () => void
    const ready = new Promise<void>(resolve => { opened = resolve })
    const oauth = new EveOAuth({ openExternal: async () => { opened() } })
    const pending = oauth.login()
    await ready
    await expect(oauth.login()).rejects.toThrow('LOGIN_BUSY')
    oauth.dispose()
    await expect(pending).rejects.toThrow('LOGIN_CANCELLED')
    const failed = new EveOAuth({ openExternal: async () => { throw new Error('private browser diagnostic') } })
    await expect(failed.login()).rejects.toThrow(/^PROVIDER_UNAVAILABLE$/)
    const server = createServer()
    await new Promise<void>(resolve => server.listen({ host: '127.0.0.1', port: 5207, exclusive: true }, resolve))
    await new Promise<void>(resolve => server.close(() => resolve()))
  })
  it('accepts only skills scope, identity and valid bounded token responses', async () => {
    for (const data of [{ ...token, scope: SCOPE + ' extra' }, { ...token, access_token: '' }, { ...token, refresh_token: null },
      { ...token, token_type: 'Basic' }, { ...token, expires_in: -1 }, { ...token, expires_in: 1e100 }]) {
      const oauth = new EveOAuth({ fetchImpl: vi.fn(async () => reply(data)) })
      await expect(oauth.refresh('synthetic')).rejects.toThrow('INVALID_RESPONSE')
    }
    for (const identity of [{ ...who, Scopes: SCOPE + ' extra' }, { ...who, CharacterID: '90000001' }, { ...who, CharacterName: 'bad\nname' }]) {
      const oauth = new EveOAuth({ fetchImpl: async (url: string) => reply(url === TOKEN ? token : identity) })
      await expect(oauth.refresh('synthetic')).rejects.toThrow('INVALID_RESPONSE')
    }
  })
  it('persists rotation callback before verify and sanitizes invalid_grant, arbitrary failures, oversized and redirected replies', async () => {
    const order: string[] = []
    const oauth = new EveOAuth({ fetchImpl: async (url: string) => {
      order.push(url === TOKEN ? 'token' : 'verify'); return reply(url === TOKEN ? token : who)
    } })
    await oauth.refresh('old-synthetic', async (refresh: string) => { expect(refresh).toBe(token.refresh_token); order.push('durable') })
    expect(order).toEqual(['token', 'durable', 'verify'])
    for (const [response, code] of [[reply({ error: 'invalid_grant', error_description: 'private' }, 400), 'RELOGIN_REQUIRED'],
      [reply({ error: 'private' }, 500), 'PROVIDER_UNAVAILABLE'], [new Response('x'.repeat(65537)), 'INVALID_RESPONSE'],
      [new Response('not json'), 'INVALID_RESPONSE'], [new Response('', { status: 302 }), 'INVALID_RESPONSE']] as const) {
      const subject = new EveOAuth({ fetchImpl: async () => response })
      await expect(subject.refresh('synthetic')).rejects.toThrow(code)
    }
    await expect(new EveOAuth({ fetchImpl: async () => { throw new Error('private credentials') } }).refresh('synthetic'))
      .rejects.toThrow(/^PROVIDER_UNAVAILABLE$/)
    const revoke = vi.fn(async () => new Response(null, { status: 200 }))
    await new EveOAuth({ fetchImpl: revoke }).revoke('synthetic-refresh')
    expect(revoke).toHaveBeenCalledWith(REVOKE, expect.objectContaining({ method: 'POST', redirect: 'error', credentials: 'omit' }))
  })
})
