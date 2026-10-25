import { describe, expect, it, vi } from 'vitest'
import { UnavailableCatalogClient } from '../catalog/adapter'
import { HostCatalogAdapter } from '../catalog/host'
import { HostClientError, type HostBridge } from '../engine/host-contract'
import { languages, type Language } from '../i18n/languages'
import { renderMessage } from '../i18n/keyed/messages'
import { readItemRequirements } from './requirements'

describe('item required skills boundary', () => {
  it('retains direct IDs, order, exact levels including zero and official name maps without recursion', async () => {
    const client = new UnavailableCatalogClient()
    const value = [{ typeId: 3329, level: 1 }, { typeId: 3300, level: 0 }]
    client.requirements = vi.fn(async () => ({ status: 'available' as const, value }))
    client.type = vi.fn(async (typeId: number) => ({ status: 'available' as const, value: {
      typeId, name: `English ${typeId}`, englishName: `English ${typeId}`, groupId: 1, path: [],
      names: { en: `Official ${typeId}`, de: `Amtlich ${typeId}` },
    } }))
    const result = await readItemRequirements(client, 587)
    expect(result.status).toBe('available')
    if (result.status !== 'available') throw new Error('requirements missing')
    expect(result.rows.map(({ typeId, level }) => ({ typeId, level }))).toEqual(value)
    expect(result.rows[0]?.information.item?.names).toEqual({ en: 'Official 3329', de: 'Amtlich 3329' })
    expect(client.requirements).toHaveBeenCalledExactlyOnceWith(587)
    expect(vi.mocked(client.type).mock.calls).toEqual([[3329], [3300]])
    expect(value).toEqual([{ typeId: 3329, level: 1 }, { typeId: 3300, level: 0 }])
  })

  it('distinguishes explicit empty requirements from unavailable and absent capability', async () => {
    const client = new UnavailableCatalogClient()
    client.type = vi.fn()
    expect(await readItemRequirements(client, 587)).toEqual({ status: 'unavailable' })
    Object.defineProperty(client, 'requirements', { value: undefined, configurable: true })
    expect(await readItemRequirements(client, 587)).toEqual({ status: 'unavailable' })
    Object.defineProperty(client, 'requirements', { value: async () => ({ status: 'available', value: [] }) })
    expect(await readItemRequirements(client, 587)).toEqual({ status: 'available', rows: [] })
    expect(client.type).not.toHaveBeenCalled()
  })

  it.each([
    null, {}, [{ typeId: -1, level: 1 }], [{ typeId: 0, level: 1 }],
    [{ typeId: 3300.5, level: 1 }], [{ typeId: 3300, level: -1 }],
    [{ typeId: 3300, level: 6 }], [{ typeId: 3300, level: 1.5 }],
    [{ typeId: 3300, level: '1' }], [null],
    [{ typeId: 3300, level: 1 }, { typeId: 3300, level: 2 }],
  ])('rejects malformed requirements rather than presenting empty or invented levels: %j', async value => {
    const client = new UnavailableCatalogClient()
    client.requirements = async () => ({ status: 'available', value } as never)
    client.type = vi.fn()
    expect(await readItemRequirements(client, 587)).toEqual({ status: 'error',
      diagnostic: { key: 'itemInfo.diagnosticEngineInvalid', params: { code: 'ENGINE_SCHEMA' } } })
    expect(client.type).not.toHaveBeenCalled()
  })

  it('preserves known ID/level when individual names are unavailable, rejected or mismatched', async () => {
    const client = new UnavailableCatalogClient()
    client.requirements = async () => ({ status: 'available', value: [
      { typeId: 3300, level: 5 }, { typeId: 3329, level: 1 }, { typeId: 3310, level: 3 },
    ] })
    client.type = async typeId => {
      if (typeId === 3300) return { status: 'unavailable', reason: 'private reason' }
      if (typeId === 3329) throw new HostClientError('ENGINE_TIMEOUT', 'private path token')
      return { status: 'available', value: { typeId: 999, name: 'Wrong', englishName: 'Wrong', groupId: 1, path: [] } }
    }
    expect(await readItemRequirements(client, 587)).toMatchObject({ status: 'available', rows: [
      { typeId: 3300, level: 5, information: { item: null, diagnostic: { key: 'itemInfo.diagnosticCatalogUnavailable' } } },
      { typeId: 3329, level: 1, information: { item: null, diagnostic: { key: 'itemInfo.diagnosticEngineTimeout' } } },
      { typeId: 3310, level: 3, information: { item: null, diagnostic: { key: 'itemInfo.diagnosticIdentityMismatch' } } },
    ] })
  })

  it.each(['ENGINE_TIMEOUT', 'ENGINE_SCHEMA', 'ENGINE_EXIT', 'private path token', -32602, null])(
    'sanitizes requirement read failure %s into retained messages in all seven locales', async code => {
      const client = new UnavailableCatalogClient()
      client.requirements = async () => { throw code === null ? new Error('private path token')
        : new HostClientError(code, 'private path token') }
      const result = await readItemRequirements(client, 587)
      expect(result.status).toBe('error')
      if (result.status !== 'error') throw new Error('error not retained')
      for (const locale of Object.keys(languages) as Language[]) {
        expect(renderMessage(locale, result.diagnostic)).not.toMatch(/private|path|token/)
      }
    })

  it('maps Host skillTypeId through the existing cached catalog details and rejects missing wire fields', async () => {
    const catalogType = vi.fn(async ({ typeId }: { typeId: number }) => ({ ok: true, result: {
      type: { typeId, name: `Type ${typeId}`, groupId: 1, categoryId: 1, published: true },
      groupName: 'Group', rack: null, attributes: {}, requiredSkills: typeId === 587 ? [{ skillTypeId: 3329, level: 1 }] : [],
    } }))
    const bridge = { catalogType, engineInfo: async () => ({ ok: true, result: { schemaVersion: 'fit-eval-v1',
      engineVersion: 'test', dataBuild: 1, dataSourceSha256: 'test', categories: [], unsupported: [] } }) } as unknown as HostBridge
    const client = new HostCatalogAdapter(bridge)
    await client.type(587)
    expect(await readItemRequirements(client, 587)).toMatchObject({ status: 'available', rows: [{ typeId: 3329, level: 1 }] })
    expect(catalogType.mock.calls).toEqual([[{ typeId: 587 }], [{ typeId: 3329 }]])
    bridge.catalogType = async () => ({ ok: true, result: {
      type: { typeId: 588, name: 'Missing requirements', groupId: 1, categoryId: 1, published: true },
      groupName: 'Group', rack: null, attributes: {},
    } })
    expect(await readItemRequirements(new HostCatalogAdapter(bridge), 588)).toEqual({ status: 'error',
      diagnostic: { key: 'itemInfo.diagnosticEngineInvalid', params: { code: 'ENGINE_SCHEMA' } } })
  })
})
