import { describe, expect, it, vi } from 'vitest'
import { DisplayCatalogAdapter, UnavailableCatalogClient } from '../catalog/adapter'
import { HostCatalogAdapter } from '../catalog/host'
import { HostClientError, type HostBridge } from '../engine/host-contract'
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
    expect(result.diagnostic).toContain('尚未验收')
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
    expect(result.diagnostic).toContain('尚未连接计算引擎')
    const production = await readItemInformation(new UnavailableCatalogClient(), 587)
    expect(production.item).toBeNull()
    expect(production.source).toBe('unavailable')
  })
  it('preserves explicit unavailability, rejects wrong identities and sanitizes exceptions', async () => {
    const client = new UnavailableCatalogClient()
    client.type = async () => ({ status: 'unavailable', reason: '目录明确不可用' })
    expect((await readItemInformation(client, 42)).diagnostic).toBe('目录明确不可用')
    client.type = async () => ({ status: 'available', value: { typeId: 43, name: 'Wrong', englishName: 'Wrong', groupId: 7, path: [] } })
    expect((await readItemInformation(client, 42)).item).toBeNull()
    client.type = async () => { throw new HostClientError('ENGINE_EXIT', 'secret path/token/stderr') }
    expect((await readItemInformation(client, 42)).diagnostic).toContain('ENGINE_EXIT')
    client.type = async () => { throw new Error('secret path/token/stderr') }
    expect((await readItemInformation(client, 42)).diagnostic).toBe('物品目录查询失败，当前数据不可用。')
  })
})
