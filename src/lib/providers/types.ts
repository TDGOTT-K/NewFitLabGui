export interface MarketSource {
  provider: 'ESI Tranquility'
  url: 'https://esi.evetech.net/latest/markets/prices/?datasource=tranquility'
  currency: 'ISK'
  priceKind: 'average_price'
  fetchedAt: string | null
  providerDate: string | null
  expiresAt: string | null
  contentSha256: string | null
  cacheState: 'fresh' | 'cached' | 'stale' | 'unavailable' | 'disconnected'
  reason: 'CONSENT_REQUIRED' | 'BROWSER_ONLY' | 'PROVIDER_UNAVAILABLE' | 'INVALID_RESPONSE' | 'CACHE_EXPIRED' | null
}
export interface MarketQuote {
  typeId: number
  status: 'available' | 'missing' | 'unavailable' | 'disconnected'
  value: number | null
  source: MarketSource
}
export interface SsoStatus {
  status: 'disconnected'
  reason: 'REGISTRATION_REQUIRED' | 'BROWSER_ONLY' | 'PROVIDER_UNAVAILABLE'
  provider: 'EVE SSO'
  scope: 'esi-skills.read_skills.v1'
  needsUserIssue: 36
}
export interface ProviderBridge {
  ssoStatus(): Promise<unknown>
  marketQuote(typeId: number): Promise<unknown>
}

declare global {
  interface Window { fitlabProviders?: ProviderBridge }
}
