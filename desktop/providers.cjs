// Main-only public provider. Never accepts URLs, credentials or paths from IPC.
const { createHash } = require('node:crypto')
const MARKET_URL = 'https://esi.evetech.net/latest/markets/prices/?datasource=tranquility'
const CONSENT = 'esi-tranquility-average'
const SOURCE = Object.freeze({ provider: 'ESI Tranquility', url: MARKET_URL, currency: 'ISK', priceKind: 'average_price' })
const MAX_BYTES = 8 * 1024 * 1024
const HOUR = 3600000
const RETRY = 30000

function ssoStatus() {
  // Registration approved in #36; real login/import still needs the #39 contract.
  return { status: 'disconnected', reason: 'HOST_UNAVAILABLE', provider: 'EVE SSO',
    scope: 'esi-skills.read_skills.v1', needsUserIssue: 39 }
}

function dateHeader(value) {
  const stamp = value ? Date.parse(value) : NaN
  return Number.isFinite(stamp) ? new Date(stamp).toISOString() : null
}

class MarketProvider {
  constructor({ consent, fetchImpl = globalThis.fetch, now = Date.now, timeoutMs = 15000 } = {}) {
    this.enabled = consent === CONSENT
    this.fetch = fetchImpl
    this.now = now
    this.timeoutMs = timeoutMs
    this.cache = null
    this.attempt = -Infinity
    this.failure = null
    this.pending = null
  }

  get enabled() { return this._enabled }
  set enabled(value) {
    this._enabled = value === true
    if (!this._enabled) this.controller?.abort()
  }

  async refresh() {
    const controller = new AbortController()
    this.controller = controller
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    let reader
    try {
      const response = await this.fetch(MARKET_URL, {
        headers: { Accept: 'application/json', 'User-Agent': 'NewFitLabGui/0.0.1 (public average-price reference)' },
        signal: controller.signal, redirect: 'error', credentials: 'omit',
      })
      if (!response.ok) throw new Error('PROVIDER_UNAVAILABLE')
      if (Number(response.headers.get('content-length')) > MAX_BYTES || !response.body) throw new Error('INVALID_RESPONSE')
      reader = response.body.getReader()
      const chunks = []
      let size = 0
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > MAX_BYTES) throw new Error('INVALID_RESPONSE')
        chunks.push(value)
      }
      const raw = Buffer.concat(chunks, size)
      let rows
      try { rows = JSON.parse(raw.toString('utf8')) } catch { throw new Error('INVALID_RESPONSE') }
      if (!Array.isArray(rows)) throw new Error('INVALID_RESPONSE')
      const prices = new Map()
      for (const row of rows) {
        const id = row?.type_id, price = row?.average_price
        if (!Number.isSafeInteger(id) || id <= 0 || prices.has(id) ||
          price != null && (typeof price !== 'number' || !Number.isFinite(price) || price < 0)) {
          throw new Error('INVALID_RESPONSE')
        }
        // adjusted_price is not average_price. Missing is null, not zero.
        prices.set(id, price ?? null)
      }
      const stamp = this.now()
      const expiresAt = dateHeader(response.headers.get('expires'))
      this.cache = { prices, stamp, validUntil: Math.min(stamp + HOUR, expiresAt ? Date.parse(expiresAt) : Infinity),
        source: { ...SOURCE, fetchedAt: new Date(stamp).toISOString(),
          providerDate: dateHeader(response.headers.get('date')), expiresAt,
          contentSha256: createHash('sha256').update(raw).digest('hex') } }
      this.failure = null
    } catch (error) {
      // No raw errors, diagnostics, headers or response bodies cross to renderer.
      this.failure = error?.message === 'INVALID_RESPONSE' ? 'INVALID_RESPONSE' : 'PROVIDER_UNAVAILABLE'
    } finally {
      if (reader) { try { await reader.cancel() } catch { /* Failed/closed stream. */ } }
      clearTimeout(timer)
      this.controller = null
    }
  }

  async quote(typeId) {
    if (!Number.isSafeInteger(typeId) || typeId <= 0) throw new Error('INVALID_REQUEST')
    if (!this.enabled) return this.result(typeId, 'disconnected', 'CONSENT_REQUIRED')
    let fresh = false
    if (this.pending) { await this.pending; fresh = true }
    else if ((!this.cache || this.now() >= this.cache.validUntil) && this.now() - this.attempt >= RETRY) {
      this.attempt = this.now()
      this.pending = this.refresh()
      try { await this.pending; fresh = true } finally { this.pending = null }
    }
    if (!this.enabled) return this.result(typeId, 'disconnected', 'CONSENT_REQUIRED')
    if (!this.cache) return this.result(typeId, 'unavailable', this.failure ?? 'PROVIDER_UNAVAILABLE')
    const stale = this.now() >= this.cache.validUntil || !!this.failure
    return this.result(typeId, stale ? 'stale' : fresh ? 'fresh' : 'cached', stale ? this.failure ?? 'CACHE_EXPIRED' : null)
  }

  result(typeId, cacheState, reason) {
    const cache = cacheState === 'disconnected' || cacheState === 'unavailable' ? null : this.cache
    const source = cache?.source ?? { ...SOURCE, fetchedAt: null, providerDate: null, expiresAt: null, contentSha256: null }
    const value = cache?.prices.get(typeId) ?? null
    return { typeId, status: value === null ? cacheState === 'disconnected' || cacheState === 'unavailable' ? cacheState : 'missing' : 'available',
      value, source: { ...source, cacheState, reason } }
  }
}

module.exports = { MarketProvider, ssoStatus, MARKET_URL, CONSENT }
