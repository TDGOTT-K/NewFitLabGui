import { afterEach, describe, expect, it, vi } from 'vitest'
import { DisplayCatalogAdapter, UnavailableCatalogClient } from './adapter'
import { buildCatalogTree } from './tree'

describe('default catalog mode', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetModules() })
  it.each([true, false])('uses the preload Host before browser defaults (DEV=%s)', async dev => {
    vi.stubEnv('DEV', dev)
    vi.stubGlobal('window', { fitlabEngine: {} })
    vi.resetModules()
    const { defaultCatalogClient, HostCatalogAdapter } = await import('./adapter')
    expect(defaultCatalogClient).toBeInstanceOf(HostCatalogAdapter)
  })
  it('uses display fixtures in development', async () => {
    vi.stubEnv('DEV', true); vi.resetModules()
    const { defaultCatalogClient } = await import('./adapter')
    const result = await defaultCatalogClient.search({ query: '' })
    expect(result.source).toBe('display-fixture')
    expect(result.items).toHaveLength(5085)
  })
  it('defaults to explicitly unavailable outside development', async () => {
    vi.stubEnv('DEV', false); vi.resetModules()
    const { defaultCatalogClient } = await import('./adapter')
    const result = await defaultCatalogClient.search({ query: '碳铅弹 S' })
    expect(result.source).toBe('unavailable')
    expect(result.items).toEqual([])
    expect(result.unavailable).toContain('暂不可用')
    for (const method of ['type', 'rack', 'charges', 'requirements'] as const) {
      expect((await defaultCatalogClient[method](178)).status).toBe('unavailable')
    }
  })
  it('unavailable queries never claim engine or mock catalog results', async () => {
    const client = new UnavailableCatalogClient()
    for (const query of ['', '178', '射弹弹药']) {
      const result = await client.search({ query })
      expect(result.source).toBe('unavailable')
      expect(result.items).toEqual([])
      expect(result.unavailable).toBeTruthy()
    }
  })
})
describe('display catalog adapter', () => {
  const client = new DisplayCatalogAdapter()
  it('delivers exact official type names and matches their local prefix without changing canonical fields', async () => {
    const result = await client.type(178)
    expect(result.status).toBe('available')
    if (result.status !== 'available') return
    expect(result.value).toMatchObject({ typeId: 178, name: '碳铅弹 S', englishName: 'Carbonized Lead S',
      names: { en: 'Carbonized Lead S', zh: '碳铅弹 S', ja: '炭化鉛弾S', de: 'Carbonized Lead S',
        ru: 'Carbonized Lead S', fr: 'Plomb trempé S' } })
  })
  it('matches individual official Japanese and Traditional prefixes, never a substring prefix', async () => {
    for (const query of [' 炭化鉛 ', '碳鉛', 'PLOMB TREMPÉ']) {
      expect((await client.search({ query, mode: 'prefix' })).items.some(item => item.typeId === 178)).toBe(true)
    }
    expect((await client.search({ query: '化鉛', mode: 'prefix' })).items.some(item => item.typeId === 178)).toBe(false)
  })
  it('contains only allowlisted public display data with a real fixture count', async () => {
    const result = await client.search({ query: '' })
    expect(result.source).toBe('display-fixture')
    expect(result.items).toHaveLength(5085)
    const excluded = [4403,15054,19660,20925,21410,28668,37479,84992,84993]
    for (const item of result.items) expect(Object.keys(item).sort()).toEqual([
      'typeId', 'name', 'englishName', 'groupId', 'path', ...(excluded.includes(item.typeId) ? [] : ['names']),
    ].sort())
    expect(buildCatalogTree(result.items).children.map(branch => branch.name)).toEqual([
      '舰船装备', '无人机', '舰船和装备改装件', '特别版用品', '军火和弹药', '未列入市场',
    ])
  })
  it('searches trimmed localized/English names, IDs and category paths; supports prefix', async () => {
    const item = await client.type(178)
    expect(item.status).toBe('available')
    const queries = [' 碳铅弹 S ', 'CARBONIZED LEAD S', '178', '射弹弹药']
    for (const query of queries) expect((await client.search({ query })).items.some(item => item.typeId === 178)).toBe(true)
    expect((await client.search({ query: 'Carb', mode: 'prefix' })).items.some(item => item.typeId === 178)).toBe(true)
    expect((await client.search({ query: 'bonized', mode: 'prefix' })).items.some(item => item.typeId === 178)).toBe(false)
    expect((await client.search({ query: '射弹弹药', filter: { path: ['无人机'] } })).items).toEqual([])
    expect((await client.search({ query: 'not-a-real-equipment-type' })).items).toEqual([])
  })
  it('does not derive rack, charges or requirements from legacy metadata', async () => {
    for (const method of ['rack', 'charges', 'requirements'] as const) expect((await client[method](178)).status).toBe('unavailable')
    expect((await client.type(-1)).status).toBe('unavailable')
    for (const filter of [{ rack: 'high' as const, index: 0 }, { moduleTypeId: 123 }]) {
      const result = await client.search({ query: '', filter })
      expect(result.items).toEqual([])
      expect(result.unavailable).toContain('暂不可用')
    }
  })
  it('exposes a labeled fixture layout only, which cannot authorize installation', async () => {
    const result = await client.layout(587)
    expect(result).toEqual({ status: 'available', value: { source: 'display-fixture',
      racks: { high: 3, med: 3, low: 4, rig: 3, sub: 0 }, hardpoints: { turret: 3, launcher: 2 } } })
    expect((await client.layout(999)).status).toBe('unavailable')
  })
})
