import { describe, expect, it } from 'vitest'
import { HostClientError } from '../engine/host-contract'
import { languages, type Language } from '../i18n/languages'
import { renderMessage, type Message } from '../i18n/keyed/messages'
import { catalogFailure } from './presentation'

const fallback: Message = { key: 'catalog.searchFailed', params: {} }
describe('retained catalog failure presentation', () => {
  it('preserves safe Host code classes without retaining process/provider text or data', () => {
    const cases = [
      ['ENGINE_START', 'catalog.engineStart'],
      ...['ENGINE_EXIT', 'ENGINE_EOF', 'ENGINE_CLOSED'].map(code => [code, 'catalog.engineDisconnected']),
      ['ENGINE_TIMEOUT', 'catalog.engineTimeout'],
      ...['ENGINE_PROTOCOL', 'ENGINE_SCHEMA'].map(code => [code, 'catalog.engineInvalid']),
      ['CATALOG_OTHER', 'catalog.engineConnectionFailed'],
      ['private/path SECRET', 'catalog.engineConnectionFailed'],
      [-32602, 'catalog.engineRejected'],
    ] as const
    for (const [code, key] of cases) {
      const error = new HostClientError(code!, 'SECRET private process text', { token: 'SECRET' })
      const message = catalogFailure(error, fallback)
      expect(message).toEqual({ key, params: { code: code === 'private/path SECRET' ? 'ENGINE_FAILURE' : String(code) } })
      expect(JSON.stringify(message)).not.toContain('SECRET')
      for (const locale of Object.keys(languages) as Language[]) {
        expect(renderMessage(locale, message)).not.toContain('SECRET')
      }
    }
  })
  it('returns the caller fallback unchanged for unknown errors without inspecting them', () => {
    const hostile = { get message(): never { throw new Error('must not read') }, data: 'SECRET' }
    for (const error of [hostile, new Error('SECRET'), null, undefined]) {
      expect(catalogFailure(error, fallback)).toBe(fallback)
    }
    const page: Message = { key: 'catalog.moreFailed', params: {} }
    const capability: Message = { key: 'catalog.capabilityFailed', params: {} }
    expect(catalogFailure('SECRET', page)).toBe(page)
    expect(catalogFailure('SECRET', capability)).toBe(capability)
  })
})
