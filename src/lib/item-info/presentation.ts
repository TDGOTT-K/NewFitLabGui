import type { MarketQuote } from '../providers/types'
import type { Message } from '../i18n/keyed/messages'

/** Old ship-info.js labels only: never a skill calculation or pilot assessment. */
export function requiredLevelLabel(level: number): string | null {
  return Number.isInteger(level) ? ['0', 'I', 'II', 'III', 'IV', 'V'][level] ?? null : null
}

export function quoteLabel(value: MarketQuote, formattedValue: string, formattedMinimum: string): Message {
  if (value.status === 'available') {
    return value.value! > 0 && value.value! < 0.01
      ? { key: 'itemInfo.quoteBelowMinimum', params: { minimum: formattedMinimum } } satisfies Message
      : { key: 'itemInfo.quotePrice', params: { value: formattedValue } } satisfies Message
  }
  if (value.status === 'missing') return { key: 'itemInfo.quoteMissing', params: {} } satisfies Message
  if (value.status === 'disconnected') return { key: 'itemInfo.quoteDisconnected', params: {} } satisfies Message
  return { key: 'itemInfo.quoteUnavailable', params: {} } satisfies Message
}

export function quoteSourceMessage(value: MarketQuote, formattedFetchedAt: string): Message {
  const consent = value.source.reason === 'CONSENT_REQUIRED' || value.source.reason === 'BROWSER_ONLY'
  const failure = Boolean(value.source.reason) && !consent
  const provider = value.source.provider
  const params = { provider, fetchedAt: formattedFetchedAt }
  if (value.source.cacheState === 'fresh') {
    if (consent) return { key: 'itemInfo.quoteSourceFreshConsent', params } satisfies Message
    if (failure) return { key: 'itemInfo.quoteSourceFreshFailure', params } satisfies Message
    return { key: 'itemInfo.quoteSourceFresh', params } satisfies Message
  }
  if (value.source.cacheState === 'cached') {
    if (consent) return { key: 'itemInfo.quoteSourceCachedConsent', params } satisfies Message
    if (failure) return { key: 'itemInfo.quoteSourceCachedFailure', params } satisfies Message
    return { key: 'itemInfo.quoteSourceCached', params } satisfies Message
  }
  if (value.source.cacheState === 'stale') {
    if (consent) return { key: 'itemInfo.quoteSourceStaleConsent', params } satisfies Message
    if (failure) return { key: 'itemInfo.quoteSourceStaleFailure', params } satisfies Message
    return { key: 'itemInfo.quoteSourceStale', params } satisfies Message
  }
  if (value.source.cacheState === 'disconnected') {
    if (consent) return { key: 'itemInfo.quoteSourceDisconnectedConsent', params: { provider } } satisfies Message
    if (failure) return { key: 'itemInfo.quoteSourceDisconnectedFailure', params: { provider } } satisfies Message
    return { key: 'itemInfo.quoteSourceDisconnected', params: { provider } } satisfies Message
  }
  if (consent) return { key: 'itemInfo.quoteSourceUnavailableConsent', params: { provider } } satisfies Message
  if (failure) return { key: 'itemInfo.quoteSourceUnavailableFailure', params: { provider } } satisfies Message
  return { key: 'itemInfo.quoteSourceUnavailable', params: { provider } } satisfies Message
}

export function infoSourceMessage(quote: MarketQuote, source: 'display-fixture' | 'engine' | 'unavailable', hasAttributeInfo: boolean): Message {
  if (quote.status === 'available') return { key: 'itemInfo.sourceQuote', params: { provider: quote.source.provider } } satisfies Message
  if (source === 'display-fixture') return { key: 'itemInfo.sourceFixture', params: {} } satisfies Message
  if (hasAttributeInfo) return { key: 'catalog.sourceMetadata', params: {} } satisfies Message
  if (source === 'engine') return { key: 'itemInfo.sourceHost', params: {} } satisfies Message
  return { key: 'itemInfo.sourceUnavailable', params: {} } satisfies Message
}
