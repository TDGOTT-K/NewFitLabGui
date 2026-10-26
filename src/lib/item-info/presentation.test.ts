import { describe, expect, it } from 'vitest'
import { languages, type Language } from '../i18n/languages'
import { renderMessage } from '../i18n/keyed/messages'
import { unavailableQuote } from '../providers/client'
import type { MarketQuote } from '../providers/types'
import { infoSourceMessage, quoteLabel, quoteSourceMessage, requiredLevelLabel } from './presentation'

describe('item information presentation messages', () => {
  it('retains the old required-level labels including real zero without inventing invalid levels', () => {
    expect([0, 1, 2, 3, 4, 5].map(requiredLevelLabel)).toEqual(['0', 'I', 'II', 'III', 'IV', 'V'])
    for (const invalid of [-1, 6, 1.5, NaN, Infinity]) expect(requiredLevelLabel(invalid)).toBeNull()
  })

  it('renders quote states and source provenance in all seven locales', () => {
    const disconnected = unavailableQuote(587)
    const quotes: MarketQuote[] = [
      disconnected,
      { ...disconnected, status: 'unavailable', source: { ...disconnected.source, reason: 'PROVIDER_UNAVAILABLE', cacheState: 'unavailable' } },
      { ...disconnected, status: 'missing', source: { ...disconnected.source, fetchedAt: '2026-04-05T12:00:00Z', contentSha256: 'a'.repeat(64), cacheState: 'cached', reason: null } },
      { ...disconnected, status: 'available', value: 12.345, source: { ...disconnected.source, fetchedAt: '2026-04-05T12:00:00Z', contentSha256: 'a'.repeat(64), cacheState: 'fresh', reason: null } },
      { ...disconnected, status: 'available', value: 0.001, source: { ...disconnected.source, fetchedAt: '2026-04-05T12:00:00Z', contentSha256: 'a'.repeat(64), cacheState: 'stale', reason: 'CACHE_EXPIRED' } },
    ]
    const expected = [
      ['itemInfo.quoteDisconnected', 'itemInfo.quoteSourceDisconnectedConsent'],
      ['itemInfo.quoteUnavailable', 'itemInfo.quoteSourceUnavailableFailure'],
      ['itemInfo.quoteMissing', 'itemInfo.quoteSourceCached'],
      ['itemInfo.quotePrice', 'itemInfo.quoteSourceFresh'],
      ['itemInfo.quoteBelowMinimum', 'itemInfo.quoteSourceStaleFailure'],
    ]
    for (const locale of Object.keys(languages) as Language[]) {
      quotes.forEach((quote, index) => {
        const [quoteKey, sourceKey] = expected[index]!
        const label = quoteLabel(quote, '12.35', '0.01')
        const source = quoteSourceMessage(quote, 'localized date')
        expect(label.key).toBe(quoteKey)
        expect(source.key).toBe(sourceKey)
        expect(renderMessage(locale, label)).not.toContain('{')
        expect(renderMessage(locale, source)).not.toContain('{')
        if (quote.source.fetchedAt) expect(renderMessage(locale, source)).toContain('localized date')
        expect(renderMessage(locale, source)).toContain('ESI Tranquility')
      })
    }
    expect(quoteSourceMessage(quotes[4]!, 'date').params).toEqual({ fetchedAt: 'date', provider: 'ESI Tranquility' })
  })

  it('selects source diagnostics without changing their provenance', () => {
    const quote = unavailableQuote(587)
    expect(infoSourceMessage(quote, 'display-fixture', false).key).toBe('itemInfo.sourceFixture')
    expect(infoSourceMessage(quote, 'engine', false).key).toBe('itemInfo.sourceHost')
    expect(infoSourceMessage(quote, 'engine', true).key).toBe('catalog.sourceMetadata')
    expect(infoSourceMessage({ ...quote, status: 'available', value: 3 }, 'engine', false)).toEqual({
      key: 'itemInfo.sourceQuote', params: { provider: 'ESI Tranquility' },
    })
  })
})
