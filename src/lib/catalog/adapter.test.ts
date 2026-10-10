import { afterEach, describe, expect, it, vi } from 'vitest'
import { DisplayCatalogAdapter, HostCatalogAdapter, UnavailableCatalogClient, type CatalogCodec, type CatalogRpc } from './adapter'
import { buildCatalogTree } from './tree'
import type { Availability, CatalogItem } from './types'

describe('default catalog mode', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.resetModules() })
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
  it('contains only allowlisted public display data with a real fixture count', async () => {
    const result = await client.search({ query: '' })
    expect(result.source).toBe('display-fixture')
    expect(result.items).toHaveLength(5085)
    for (const item of result.items) expect(Object.keys(item).sort()).toEqual(['typeId', 'name', 'englishName', 'groupId', 'path'].sort())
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

describe('Host catalog adapter', () => {
  it('routes only catalog methods through the supplied published-schema codec', async () => {
    const wire = { deliberatelyOpaque: true }
    const item: CatalogItem = { typeId: 42, name: 'Name', englishName: 'Name', groupId: 1, path: ['Category'] }
    const codec: CatalogCodec = {
      searchRequest: vi.fn(() => wire), searchResult: vi.fn(() => ({ items: [item], source: 'engine' as const })),
      typeRequest: vi.fn(() => wire), typeResult: vi.fn(() => ({ status: 'available' as const, value: item })),
      chargesRequest: vi.fn(() => wire), chargesResult: vi.fn(() => ({ status: 'available' as const, value: [178] })),
      rack: vi.fn(() => ({ status: 'available' as const, value: 'high' as const })),
      requirements: vi.fn(() => ({ status: 'unavailable' as const, reason: 'unsupported' })),
    }
    const rpc = vi.fn<CatalogRpc>(async () => wire)
    const client = new HostCatalogAdapter(rpc, codec)
    expect((await client.search({ query: 'Name', mode: 'prefix' })).source).toBe('engine')
    expect(codec.searchRequest).toHaveBeenCalledWith({ query: 'Name', mode: 'prefix' })
    expect(await client.type(42)).toEqual({ status: 'available', value: item })
    expect(await client.charges(42)).toEqual({ status: 'available', value: [178] })
    expect(await client.rack(42)).toEqual({ status: 'available', value: 'high' })
    expect((await client.requirements(42)).status).toBe('unavailable')
    expect(rpc.mock.calls.map(call => call[0])).toEqual(['catalog.search', 'catalog.type', 'catalog.charges', 'catalog.type', 'catalog.type'])
    for (const [, params] of rpc.mock.calls) expect(params).toBe(wire)
  })
  it('preserves an unavailable response rather than inventing a value', async () => {
    const missing: Availability<CatalogItem> = { status: 'unavailable', reason: 'type unsupported' }
    const codec = { typeRequest: () => ({}), typeResult: () => missing } as unknown as CatalogCodec
    const client = new HostCatalogAdapter(async () => ({}), codec)
    expect(await client.type(999)).toBe(missing)
    expect((await client.layout(999)).status).toBe('unavailable')
    expect((await client.states(999)).status).toBe('unavailable')
    expect((await client.inventory(999)).status).toBe('unavailable')
  })
  it('decodes optional fitting metadata through catalog.type, without speculative wire fields', async () => {
    const response = { opaque: true }, request = { published: true }
    const codec = {
      typeRequest: () => request,
      layout: vi.fn(() => ({ status: 'available' as const, value: { source: 'engine' as const,
        racks: { high: 1, med: 0, low: 0, rig: 0, sub: 0 } } })),
      states: vi.fn(() => ({ status: 'available' as const, value: ['offline', 'online'] })),
      inventory: vi.fn(() => ({ status: 'available' as const, value: 'drone' as const })),
    } as unknown as CatalogCodec
    const rpc = vi.fn<CatalogRpc>(async () => response), client = new HostCatalogAdapter(rpc, codec)
    expect((await client.layout(587)).status).toBe('available')
    expect((await client.states(42)).status).toBe('available')
    expect((await client.inventory(123)).status).toBe('available')
    expect(rpc.mock.calls).toEqual(Array.from({ length: 3 }, () => ['catalog.type', request]))
    expect(codec.layout).toHaveBeenCalledWith(response)
    expect(codec.states).toHaveBeenCalledWith(response)
    expect(codec.inventory).toHaveBeenCalledWith(response)
  })
})
