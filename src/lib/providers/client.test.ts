import { describe, expect, it, vi } from 'vitest'
import { ProviderClient, unavailableQuote, validQuote } from './client'
import type { MarketQuote } from './types'

const fresh = (): MarketQuote => ({ ...unavailableQuote(587), status: 'available', value: 2345.6,
  source: { ...unavailableQuote(587).source, fetchedAt: '2026-01-01T00:00:00Z', contentSha256: 'a'.repeat(64), cacheState: 'fresh', reason: null } })

describe('normalized provider client', () => {
  it('keeps browser-only mode disconnected without network or storage', async () => {
    const client = new ProviderClient()
    expect(await client.quote(587)).toEqual(unavailableQuote(587))
    expect(await client.sso()).toMatchObject({ status: 'disconnected', reason: 'BROWSER_ONLY' })
  })
  it('preserves provenance/cache/missing and genuine zero without performing valuation', async () => {
    const q = fresh(), marketQuote = vi.fn().mockResolvedValue(q)
    const client = new ProviderClient({ marketQuote, ssoStatus: async () => ({ status: 'disconnected', reason: 'REGISTRATION_REQUIRED' }) })
    expect(await client.quote(587)).toEqual(q)
    expect(marketQuote).toHaveBeenCalledWith(587)
    for (const cacheState of ['fresh', 'cached', 'stale'] as const) {
      q.source.cacheState = cacheState
      q.value = 0
      expect((await client.quote(587)).value).toBe(0)
      q.value = null; q.status = 'missing'
      expect((await client.quote(587)).status).toBe('missing')
      q.status = 'available'
    }
    expect(await client.sso()).toMatchObject({ reason: 'REGISTRATION_REQUIRED', needsUserIssue: 36 })
  })
  it('rejects source-free, mismatched, invalid and fabricated unavailable numeric replies', async () => {
    const q = fresh()
    for (const bad of [null, {}, { value: 0 }, { ...q, typeId: 588 }, { ...q, value: -1 }, { ...q, value: Infinity },
      { ...q, value: '1' }, { ...q, status: 'missing' }, { ...q, source: { ...q.source, provider: 'unknown' } },
      { ...q, source: { ...q.source, fetchedAt: null } }, { ...q, source: { ...q.source, contentSha256: null } },
      { ...q, source: { ...q.source, providerDate: 'bad' } }, { ...q, source: { ...q.source, url: 'https://evil.test' } },
      { ...q, source: { ...q.source, cacheState: 'unavailable' } }, { ...unavailableQuote(587), value: 0 }]) {
      expect(validQuote(bad, 587)).toBe(false)
      const client = new ProviderClient({ marketQuote: async () => bad, ssoStatus: async () => bad })
      expect(await client.quote(587)).toEqual(unavailableQuote(587, 'PROVIDER_UNAVAILABLE'))
      expect((await client.sso()).reason).toBe('PROVIDER_UNAVAILABLE')
    }
  })
  it('sanitizes rejected bridge calls instead of leaking diagnostic text', async () => {
    const failure = async () => { throw new Error('private bridge detail') }
    const client = new ProviderClient({ marketQuote: failure, ssoStatus: failure })
    expect(await client.quote(587)).toEqual(unavailableQuote(587, 'PROVIDER_UNAVAILABLE'))
    expect((await client.sso()).reason).toBe('PROVIDER_UNAVAILABLE')
  })
})
