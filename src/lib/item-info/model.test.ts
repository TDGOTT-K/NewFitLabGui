import { describe, expect, it, vi } from 'vitest'
import { DisplayCatalogAdapter, UnavailableCatalogClient } from '../catalog/adapter'
import { HostCatalogAdapter } from '../catalog/host'
import { HostClientError, type HostBridge } from '../engine/host-contract'
import officialFixture from '../catalog/official-test-fixture.json'
import { renderMessage } from '../i18n/keyed/messages'
import { languages, type Language } from '../i18n/languages'
import { readItemInformation } from './model'

describe('item metadata boundary', () => {
  it('uses catalog.type and preserves metadata without attributes, prices or fallback zeroes', async () => {
    const type = vi.fn(async () => ({ status: 'available' as const,
      value: { typeId: 42, name: 'Catalog name', englishName: 'Catalog name', groupId: 7, path: ['Group'] } }))
    const client = new UnavailableCatalogClient()
    client.type = type
    const result = await readItemInformation(client, 42)
    expect(type).toHaveBeenCalledExactlyOnceWith(42)
    expect(result.item?.name).toBe('Catalog name')
    expect(result.diagnostic).toEqual({ key: 'itemInfo.diagnosticMetadataPending', params: {} })
    expect(result.item).not.toHaveProperty('attributes')
    expect(result.item).not.toHaveProperty('price')
  })
  it('reads the published Host catalog.type; raw numeric attributes are not UI content', async () => {
    const bridge = {
      catalogType: vi.fn(async () => ({ ok: true as const, result: {
        type: { typeId: 587, name: 'Host Rifter', groupId: 25, categoryId: 6, published: true },
        groupName: 'Frigate', rack: null, attributes: { 48: 99 }, requiredSkills: [],
      } })),
      engineInfo: async () => ({ ok: true as const, result: { schemaVersion: 'fit-eval-v1', engineVersion: 'test',
        dataBuild: 1, dataSourceSha256: 'test', unsupported: [], categories: [] } }),
    } as unknown as HostBridge
    const result = await readItemInformation(new HostCatalogAdapter(bridge), 587)
    expect(bridge.catalogType).toHaveBeenCalledWith({ typeId: 587 })
    expect(result.source).toBe('engine')
    expect(result.item?.name).toBe('Host Rifter')
    expect(result.item).not.toHaveProperty('description')
    expect(result.item).not.toHaveProperty('attributes')
  })
  it('keeps the public fixed Rifter description development-only and display-labelled', async () => {
    const result = await readItemInformation(new DisplayCatalogAdapter(), 587)
    expect(result.source).toBe('display-fixture')
    expect(result.item?.description).toContain('米玛塔尔起义')
    expect(result.diagnostic).toEqual({ key: 'itemInfo.diagnosticFixture', params: {} })
    const production = await readItemInformation(new UnavailableCatalogClient(), 587)
    expect(production.item).toBeNull()
    expect(production.source).toBe('unavailable')
  })
  it('preserves explicit unavailability, rejects wrong identities and sanitizes exceptions', async () => {
    const client = new UnavailableCatalogClient()
    client.type = async () => ({ status: 'unavailable', reason: '目录明确不可用' })
    expect((await readItemInformation(client, 42)).unavailableReason).toBe('目录明确不可用')
    expect((await readItemInformation(client, 42)).diagnostic).toEqual({
      key: 'itemInfo.diagnosticCatalogUnavailable', params: {},
    })
    client.type = async () => ({ status: 'available', value: { typeId: 43, name: 'Wrong', englishName: 'Wrong', groupId: 7, path: [] } })
    expect((await readItemInformation(client, 42)).item).toBeNull()
    client.type = async () => { throw new HostClientError('ENGINE_EXIT', 'secret path/token/stderr') }
    expect((await readItemInformation(client, 42)).diagnostic).toEqual({
      key: 'itemInfo.diagnosticEngineDisconnected', params: { code: 'ENGINE_EXIT' },
    })
    client.type = async () => { throw new Error('secret path/token/stderr') }
    expect((await readItemInformation(client, 42)).diagnostic).toEqual({ key: 'itemInfo.diagnosticReadFailed', params: {} })
  })
  it('retains official Host identity, numeric values and metadata maps without mutation', async () => {
    const sample = officialFixture.items[0]!
    const catalogType = vi.fn(async () => ({ ok: true, result: structuredClone(sample) }))
    const bridge = { catalogType, engineInfo: async () => ({ ok: true, result: {
      schemaVersion: 'fit-eval-v1', engineVersion: 'test', dataBuild: officialFixture.dataBuild,
      dataSourceSha256: officialFixture.dataSourceSha256, unsupported: [], categories: [],
    } }) } as unknown as HostBridge
    const result = await readItemInformation(new HostCatalogAdapter(bridge), sample.type.typeId)
    expect(result.source).toBe('engine')
    expect(result.item).toMatchObject({ typeId: sample.type.typeId, name: sample.type.name,
      englishName: sample.type.name, groupId: sample.type.groupId, names: sample.type.names,
      pathNames: [sample.type.categoryNames, sample.type.groupNames], attributes: sample.attributes,
      attributeInfo: sample.attributeInfo })
    expect(result.item).not.toHaveProperty('price')
    expect(sample).toEqual(officialFixture.items[0])
  })
  it.each([
    ['ENGINE_START', 'itemInfo.diagnosticEngineStart'],
    ['ENGINE_EXIT', 'itemInfo.diagnosticEngineDisconnected'],
    ['ENGINE_EOF', 'itemInfo.diagnosticEngineDisconnected'],
    ['ENGINE_CLOSED', 'itemInfo.diagnosticEngineDisconnected'],
    ['ENGINE_TIMEOUT', 'itemInfo.diagnosticEngineTimeout'],
    ['ENGINE_PROTOCOL', 'itemInfo.diagnosticEngineInvalid'],
    ['ENGINE_SCHEMA', 'itemInfo.diagnosticEngineInvalid'],
    [-32602, 'itemInfo.diagnosticEngineRejected'],
    ['ENGINE_FAILURE', 'itemInfo.diagnosticEngineConnectionFailed'],
    ['private path/token', 'itemInfo.diagnosticEngineConnectionFailed'],
  ])('keeps %s diagnostics reactive and sanitized in all seven locales', async (code, key) => {
    const client = new UnavailableCatalogClient()
    client.type = async () => { throw new HostClientError(code, 'secret path/token/stderr') }
    const result = await readItemInformation(client, 42)
    const safeCode = code === 'private path/token' ? 'ENGINE_FAILURE' : String(code)
    expect(result).toMatchObject({ item: null, source: 'unavailable', diagnostic: { key, params: { code: safeCode } } })
    for (const locale of Object.keys(languages) as Language[]) {
      expect(renderMessage(locale, result.diagnostic)).toContain(safeCode)
      expect(renderMessage(locale, result.diagnostic)).not.toMatch(/secret|path|token|stderr/)
    }
  })
})
