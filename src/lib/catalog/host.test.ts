import { describe, expect, it, vi } from 'vitest'
import { HostCatalogAdapter } from './host'
import type { HostBridge, HostEngineInfo, HostReply } from '../engine/host-contract'

const info: HostEngineInfo = { schemaVersion: 'fit-eval-v1', engineVersion: 'test-host', dataBuild: 3503375,
  dataSourceSha256: 'test-data', unsupported: ['cap.stability', 'damage.applied', 'fighters'],
  categories: [{ categoryId: 7, groups: [{ groupId: 55, name: 'Projectile Weapon', published: true }] },
    { categoryId: 8, groups: [{ groupId: 83, name: 'Projectile Ammo', published: true }] }] }
const gun = { typeId: 2889, name: '200mm AutoCannon II', groupId: 55, categoryId: 7, published: true }
const charge = { typeId: 12608, name: 'Hail S', groupId: 83, categoryId: 8, published: true }
const ok = (result: unknown): HostReply => ({ ok: true, result })
const bridge = (): HostBridge => ({
  engineInfo: vi.fn(async () => ok(info)), evaluateFit: vi.fn(async () => ok({})),
  searchCatalog: vi.fn(async () => ok({ total: 1, offset: 0, types: [gun] })),
  catalogType: vi.fn(async () => ok({ type: gun, groupName: 'Projectile Weapon', rack: 'high', attributes: { 50: 4 },
    requiredSkills: [{ skillTypeId: 3300, level: 1 }] })),
  catalogCharges: vi.fn(async () => ok({ total: 1, offset: 0, types: [charge] })),
})

describe('published Host catalog adapter', () => {
  it('maps actual summaries, group tree, declared rack and requiredSkills; never invents category names', async () => {
    const api = bridge(), client = new HostCatalogAdapter(api)
    const result = await client.search({ query: ' 200mm ', mode: 'prefix' })
    expect(api.searchCatalog).toHaveBeenCalledWith({ query: '200mm', prefix: true, limit: 500, offset: 0 })
    expect(result).toEqual({ source: 'engine', items: [{ typeId: gun.typeId, name: gun.name, englishName: gun.name,
      groupId: 55, path: ['Category 7', 'Projectile Weapon'] }] })
    expect(await client.type(gun.typeId)).toEqual({ status: 'available', value: result.items[0] })
    expect(await client.rack(gun.typeId)).toEqual({ status: 'available', value: 'high' })
    expect(await client.requirements(gun.typeId)).toEqual({ status: 'available', value: [{ typeId: 3300, level: 1 }] })
    expect(await client.charges(gun.typeId)).toEqual({ status: 'available', value: [charge.typeId] })
    expect(api.catalogCharges).toHaveBeenCalledWith({ moduleTypeId: gun.typeId, offset: 0, limit: 500 })
    expect(api.engineInfo).toHaveBeenCalledTimes(1)
    expect((await client.info()).dataBuild).toBe(3503375)
  })
  it('loads every page and applies category/group, drone, and compatible-charge filters', async () => {
    const api = bridge(), client = new HostCatalogAdapter(api)
    api.searchCatalog = vi.fn(async request => ok({ total: 2, offset: request.offset, types: [
      { ...gun, typeId: request.offset === 0 ? 2889 : 42 },
    ] }))
    expect((await client.search({ query: '', filter: { path: ['Category 7', 'Projectile Weapon'] } })).items).toHaveLength(2)
    expect(api.searchCatalog).toHaveBeenLastCalledWith({ query: '', prefix: false, categoryId: 7, groupId: 55, offset: 1, limit: 500 })
    await client.search({ query: 'Hob', filter: { bay: 'drone' } })
    expect(api.searchCatalog).toHaveBeenLastCalledWith({ query: 'Hob', prefix: false, categoryId: 18, offset: 1, limit: 500 })
    expect((await client.search({ query: 'hail', filter: { moduleTypeId: gun.typeId } })).items[0]?.typeId).toBe(charge.typeId)
    expect((await client.search({ query: 'nonmatching', filter: { moduleTypeId: gun.typeId } })).items).toEqual([])
    expect((await client.search({ query: '', filter: { path: ['unknown'] } })).items).toEqual([])
  })
  it('keeps null racks and undeclared editing capabilities unavailable; empty charges remain a real empty list', async () => {
    const api = bridge(), client = new HostCatalogAdapter(api)
    api.catalogType = async () => ok({ type: gun, groupName: 'Projectile Weapon', rack: null, attributes: {}, requiredSkills: [] })
    api.catalogCharges = async () => ok({ total: 0, offset: 0, types: [] })
    expect((await client.rack(gun.typeId)).status).toBe('unavailable')
    expect(await client.charges(gun.typeId)).toEqual({ status: 'available', value: [] })
    for (const method of ['layout', 'states', 'inventory'] as const) expect((await client[method](587)).status).toBe('unavailable')
    const filtered = await client.search({ query: '', filter: { rack: 'high', index: 0 } })
    expect(filtered.items).toEqual([]); expect(filtered.unavailable).toBeTruthy()
  })
  it('surfaces RPC and schema errors instead of manufacturing catalog values', async () => {
    const api = bridge(), client = new HostCatalogAdapter(api)
    api.catalogType = async () => ({ ok: false, error: { code: -32602, message: 'Unknown typeId -1.' } })
    await expect(client.type(-1)).rejects.toMatchObject({ code: -32602, message: 'Unknown typeId -1.' })
    api.catalogType = async () => ok({ type: gun, groupName: 'Projectile Weapon', rack: 2, attributes: {}, requiredSkills: [] })
    await expect(client.rack(2889)).rejects.toMatchObject({ code: 'ENGINE_SCHEMA' })
    api.searchCatalog = async () => ok({ total: 2, offset: 0, types: [] })
    await expect(client.search({ query: '' })).rejects.toMatchObject({ code: 'ENGINE_SCHEMA' })
  })
})
