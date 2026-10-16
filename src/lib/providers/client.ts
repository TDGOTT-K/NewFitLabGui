import type { MarketQuote, ProviderBridge, SsoStatus } from './types'

const URL = 'https://esi.evetech.net/latest/markets/prices/?datasource=tranquility'
export function unavailableQuote(typeId: number, reason: 'BROWSER_ONLY' | 'PROVIDER_UNAVAILABLE' = 'BROWSER_ONLY'): MarketQuote {
  return { typeId, status: reason === 'BROWSER_ONLY' ? 'disconnected' : 'unavailable', value: null,
    source: { provider: 'ESI Tranquility', url: URL, currency: 'ISK', priceKind: 'average_price',
      fetchedAt: null, providerDate: null, expiresAt: null, contentSha256: null,
      cacheState: reason === 'BROWSER_ONLY' ? 'disconnected' : 'unavailable', reason } }
}
const date = (value: unknown) => value === null || typeof value === 'string' && Number.isFinite(Date.parse(value))

// Normalize again at the renderer boundary; never render malformed source-free numbers.
export function validQuote(value: unknown, typeId: number): value is MarketQuote {
  if (!value || typeof value !== 'object') return false
  const q = value as MarketQuote, s = q.source
  if (q.typeId !== typeId || !s || s.provider !== 'ESI Tranquility' || s.url !== URL ||
    s.currency !== 'ISK' || s.priceKind !== 'average_price' ||
    !date(s.fetchedAt) || !date(s.providerDate) || !date(s.expiresAt) ||
    ![null, 'CONSENT_REQUIRED', 'BROWSER_ONLY', 'PROVIDER_UNAVAILABLE', 'INVALID_RESPONSE', 'CACHE_EXPIRED'].includes(s.reason)) return false
  if (['fresh', 'cached', 'stale'].includes(s.cacheState)) {
    if (s.fetchedAt === null || typeof s.contentSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(s.contentSha256)) return false
    return q.status === 'available' && typeof q.value === 'number' && Number.isFinite(q.value) && q.value >= 0 || q.status === 'missing' && q.value === null
  }
  return (s.cacheState === 'unavailable' || s.cacheState === 'disconnected') &&
    q.status === s.cacheState && q.value === null && s.fetchedAt === null && s.contentSha256 === null
}

export class ProviderClient {
  private bridge?: ProviderBridge
  constructor(bridge?: ProviderBridge) { this.bridge = bridge }
  async quote(typeId: number): Promise<MarketQuote> {
    if (!this.bridge) return unavailableQuote(typeId)
    try {
      const result = await this.bridge.marketQuote(typeId)
      if (validQuote(result, typeId)) return result
    } catch { /* Only stable UI diagnostics, never raw IPC failures. */ }
    return unavailableQuote(typeId, 'PROVIDER_UNAVAILABLE')
  }
  async sso(): Promise<SsoStatus> {
    const fallback: SsoStatus = { status: 'disconnected', reason: this.bridge ? 'PROVIDER_UNAVAILABLE' : 'BROWSER_ONLY',
      provider: 'EVE SSO', scope: 'esi-skills.read_skills.v1', needsUserIssue: 39 }
    if (!this.bridge) return fallback
    try {
      const value = await this.bridge.ssoStatus() as SsoStatus | null
      if (value?.status === 'disconnected' && value.reason === 'HOST_UNAVAILABLE') return { ...fallback, reason: value.reason, needsUserIssue: 39 }
    } catch { /* Disconnected is safe even when the main bridge fails. */ }
    return fallback
  }
}

export const providerClient = new ProviderClient(typeof window === 'undefined' ? undefined : window.fitlabProviders)
