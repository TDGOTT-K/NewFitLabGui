// Public native-client registration explicitly approved in issue #36.
// Only CLIENT_ID was read from the authorized eve_sso.py source.
const { randomBytes, createHash, timingSafeEqual } = require('node:crypto')
const http = require('node:http')
const CLIENT_ID = '4799765cb7bc470fa6477b18a64c4df2'
const REDIRECT = 'http://127.0.0.1:5207/api/eve/callback'
const SCOPE = 'esi-skills.read_skills.v1'
const AUTH = 'https://login.eveonline.com/v2/oauth/authorize/'
const TOKEN = 'https://login.eveonline.com/v2/oauth/token'
const VERIFY = 'https://login.eveonline.com/oauth/verify'
const REVOKE = 'https://login.eveonline.com/v2/oauth/revoke'
const CODES = new Set(['PORT_BUSY', 'LOGIN_BUSY', 'LOGIN_CANCELLED', 'LOGIN_TIMEOUT', 'INVALID_CALLBACK',
  'INVALID_RESPONSE', 'PROVIDER_UNAVAILABLE', 'RELOGIN_REQUIRED', 'STORAGE_FAILED', 'ENCRYPTION_UNAVAILABLE',
  'HOST_UNAVAILABLE', 'ACCOUNT_MISSING', 'INVALID_REQUEST', 'IPC_DENIED', 'METHOD_DENIED'])
const safeCode = error => CODES.has(error?.message) ? error.message : 'PROVIDER_UNAVAILABLE'
const fail = code => { throw new Error(code) }
const tokenText = value => typeof value === 'string' && value.length > 0 && value.length <= 16384 && !/[\s\x00-\x1f\x7f]/.test(value)

class EveOAuth {
  constructor({ openExternal, fetchImpl = globalThis.fetch, createServer = http.createServer,
    random = randomBytes, timeoutMs = 15000, loginTimeoutMs = 180000 } = {}) {
    Object.assign(this, { openExternal, fetch: fetchImpl, createServer, random, timeoutMs, loginTimeoutMs })
    this.pending = null
    this.controllers = new Set()
    this.disposed = false
  }
  async request(url, options, json = true) {
    if (this.disposed) fail('LOGIN_CANCELLED')
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), this.timeoutMs)
    this.controllers.add(controller)
    let reader
    try {
      const response = await this.fetch(url, { ...options, signal: controller.signal, redirect: 'error', credentials: 'omit' })
      if (!response.body || Number(response.headers.get('content-length')) > 65536) fail('INVALID_RESPONSE')
      reader = response.body.getReader()
      const chunks = []; let size = 0
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > 65536) fail('INVALID_RESPONSE')
        chunks.push(value)
      }
      if (!json) return
      let data
      try { data = JSON.parse(Buffer.concat(chunks, size).toString('utf8')) } catch { fail('INVALID_RESPONSE') }
      if (!response.ok) fail(data?.error === 'invalid_grant' ? 'RELOGIN_REQUIRED' : 'PROVIDER_UNAVAILABLE')
      return data
    } catch (error) { fail(safeCode(error)) }
    finally { clearTimeout(timer); this.controllers.delete(controller); if (reader) await reader.cancel().catch(() => {}) }
  }
  async exchange(params, rotated) {
    const data = await this.request(TOKEN, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: CLIENT_ID, ...params }).toString() })
    if (!tokenText(data?.access_token) || !tokenText(data?.refresh_token) ||
      data.token_type?.toLowerCase() !== 'bearer' || !Number.isFinite(data.expires_in) || data.expires_in <= 0 || data.expires_in > 86400 ||
      data.scope !== undefined && data.scope !== SCOPE) fail('INVALID_RESPONSE')
    // Rotation must be durable even if the subsequent identity verification fails.
    if (rotated) await rotated(data.refresh_token)
    const who = await this.request(VERIFY, { headers: { Authorization: `Bearer ${data.access_token}` } })
    if (!Number.isSafeInteger(who?.CharacterID) || who.CharacterID <= 0 || typeof who.CharacterName !== 'string' ||
      !who.CharacterName.length || who.CharacterName.length > 200 || /[\x00-\x1f\x7f]/.test(who.CharacterName) || who.Scopes !== SCOPE) fail('INVALID_RESPONSE')
    return { characterId: who.CharacterID, name: who.CharacterName, accessToken: data.access_token,
      refreshToken: data.refresh_token, expiresAt: Date.now() + data.expires_in * 1000 }
  }
  refresh(refreshToken, rotated) { return this.exchange({ grant_type: 'refresh_token', refresh_token: refreshToken }, rotated) }
  async revoke(refreshToken) {
    try { await this.request(REVOKE, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: CLIENT_ID, token: refreshToken, token_type_hint: 'refresh_token' }).toString() }, false) }
    catch { /* Best effort after local removal. Never report raw provider errors. */ }
  }
  async login() {
    if (this.disposed) fail('LOGIN_CANCELLED')
    if (this.pending) fail('LOGIN_BUSY')
    const state = this.random(32).toString('base64url'), verifier = this.random(32).toString('base64url')
    const authorize = new URL(AUTH)
    authorize.search = new URLSearchParams({ response_type: 'code', client_id: CLIENT_ID, redirect_uri: REDIRECT,
      scope: SCOPE, state, code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url') }).toString()
    let server, timer, settle
    const callback = new Promise((resolve, reject) => { settle = (error, code) => error ? reject(new Error(error)) : resolve(code) })
    // Install a rejection handler before binding/opening the browser.
    callback.catch(() => {})
    const close = () => { clearTimeout(timer); server?.close() }
    this.pending = () => settle('LOGIN_CANCELLED')
    try {
      server = this.createServer((req, res) => {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8')
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'")
        res.setHeader('Referrer-Policy', 'no-referrer')
        let url
        try { url = new URL(req.url, REDIRECT) } catch { res.writeHead(400); res.end(); return }
        if (req.method !== 'GET' || req.headers.host !== '127.0.0.1:5207' || req.url.split('?')[0] !== '/api/eve/callback' || url.origin !== new URL(REDIRECT).origin ||
          url.pathname !== '/api/eve/callback') { res.writeHead(404); res.end(); return }
        const incoming = url.searchParams.get('state') ?? ''
        const validState = Buffer.byteLength(incoming) === Buffer.byteLength(state) && timingSafeEqual(Buffer.from(incoming), Buffer.from(state))
        if (!validState || url.searchParams.getAll('state').length !== 1) { res.writeHead(400); res.end('Invalid callback.'); return }
        const code = url.searchParams.get('code')
        const error = url.searchParams.has('error')
        if (error || !tokenText(code) || url.searchParams.getAll('code').length !== 1) {
          res.writeHead(400); res.end('Authorization cancelled.'); settle(error ? 'LOGIN_CANCELLED' : 'INVALID_CALLBACK'); return
        }
        res.end('Authorization received. You can close this window.')
        settle(null, code)
      })
      await new Promise((resolve, reject) => {
        server.once('error', error => reject(new Error(error.code === 'EADDRINUSE' ? 'PORT_BUSY' : 'PROVIDER_UNAVAILABLE')))
        server.listen({ host: '127.0.0.1', port: 5207, exclusive: true }, resolve)
      })
      timer = setTimeout(() => settle('LOGIN_TIMEOUT'), this.loginTimeoutMs)
      await this.openExternal(authorize.toString())
      const code = await callback
      close() // Stop accepting callbacks before exchanging the one-use code.
      return await this.exchange({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier })
    } catch (error) { fail(safeCode(error)) }
    finally { close(); this.pending = null }
  }
  dispose() { this.disposed = true; this.pending?.(); for (const controller of this.controllers) controller.abort() }
}
module.exports = { EveOAuth, CLIENT_ID, REDIRECT, SCOPE, AUTH, TOKEN, VERIFY, REVOKE, safeCode }
