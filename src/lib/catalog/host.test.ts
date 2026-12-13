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
  it('consumes native nullable layout and distinct meaningful/accepted states without constructing rule tables', async () => {
    const api = bridge()
    const fields = { slots: { high: 3, med: 3, low: 4, rig: 3, sub: null }, hardpoints: { turret: 3, launcher: null },
      metadataStates: ['offline', 'online'], acceptedStates: ['offline', 'online', 'active', 'overload'], unsupported: ['subsystem.contributions'] }
    api.catalogType = async ({ typeId }) => ok({ type: { ...gun, typeId }, groupName: 'Projectile Weapon', rack: 'high', attributes: {}, requiredSkills: [], ...fields })
    const client = new HostCatalogAdapter(api)
    expect(await client.layout(gun.typeId)).toEqual({ status: 'available', value: { source: 'engine', racks: fields.slots, hardpoints: fields.hardpoints, unsupported: fields.unsupported } })
    expect(await client.states(gun.typeId)).toEqual({ status: 'available', value: ['offline', 'online'] })
    expect(await client.acceptedStates(gun.typeId)).toEqual({ status: 'available', value: fields.acceptedStates })
    api.catalogType = async ({ typeId }) => ok({ type: { ...gun, typeId }, groupName: 'Projectile Weapon', rack: 'high', attributes: {}, requiredSkills: [], ...fields, slots: { ...fields.slots, high: -1 } })
    await expect(client.layout(42)).rejects.toMatchObject({ code: 'ENGINE_SCHEMA' })
    api.catalogType = async ({ typeId }) => ok({ type: { ...gun, typeId }, groupName: 'Projectile Weapon', rack: 'high', attributes: {}, requiredSkills: [], ...fields, acceptedStates: ['offline'] })
    await expect(client.states(43)).rejects.toMatchObject({ code: 'ENGINE_SCHEMA' })
  })
  it('maps actual summaries, group tree, declared rack and requiredSkills; never invents category names', async () => {
    const api = bridge(), client = new HostCatalogAdapter(api)
    const result = await client.search({ query: ' 200mm ', mode: 'prefix' })
    expect(api.searchCatalog).toHaveBeenCalledWith({ query: '200mm', prefix: true, limit: 500, offset: 0 })
    expect(result).toEqual({ source: 'engine', total: 1, items: [{ typeId: gun.typeId, name: gun.name, englishName: gun.name,
      groupId: 55, categoryId: 7, path: ['Category 7', 'Projectile Weapon'] }] })
    expect(await client.type(gun.typeId)).toEqual({ status: 'available', value: result.items[0] })
    expect(await client.rack(gun.typeId)).toEqual({ status: 'available', value: 'high' })
    expect(await client.requirements(gun.typeId)).toEqual({ status: 'available', value: [{ typeId: 3300, level: 1 }] })
    expect(await client.charges(gun.typeId)).toEqual({ status: 'available', value: [charge.typeId] })
    expect(api.catalogCharges).toHaveBeenCalledWith({ moduleTypeId: gun.typeId, offset: 0, limit: 500 })
    expect(api.engineInfo).toHaveBeenCalledTimes(1)
    expect((await client.info()).dataBuild).toBe(3503375)
  })
  it('loads one page at a time and applies category/group, drone, and compatible-charge filters', async () => {
    const api = bridge(), client = new HostCatalogAdapter(api)
    api.searchCatalog = vi.fn(async request => ok({ total: 2, offset: request.offset, types: [
      { ...gun, typeId: request.offset === 0 ? 2889 : 42 },
    ] }))
    const first = await client.search({ query: '', filter: { path: ['Category 7', 'Projectile Weapon'] } })
    expect(first.items).toHaveLength(1)
    expect(first.nextOffset).toBe(1)
    expect(first.total).toBe(2)
    expect(api.searchCatalog).toHaveBeenCalledTimes(1)
    const second = await client.search({ query: '', filter: { path: ['Category 7', 'Projectile Weapon'] }, offset: first.nextOffset })
    expect(second.items.map(item => item.typeId)).toEqual([42])
    expect(second.nextOffset).toBeUndefined()
    expect(second.total).toBe(2)
    expect(api.searchCatalog).toHaveBeenLastCalledWith({ query: '', prefix: false, categoryId: 7, groupId: 55, offset: 1, limit: 500 })
    await client.search({ query: 'Hob', filter: { bay: 'drone' } })
    expect(api.searchCatalog).toHaveBeenLastCalledWith({ query: 'Hob', prefix: false, categoryId: 18, offset: 0, limit: 500 })
    expect((await client.search({ query: 'hail', filter: { moduleTypeId: gun.typeId } })).items[0]?.typeId).toBe(charge.typeId)
    expect((await client.search({ query: 'nonmatching', filter: { moduleTypeId: gun.typeId } })).items).toEqual([])
    expect((await client.search({ query: '', filter: { path: ['unknown'] } })).items).toEqual([])
  })
  it('pages full charge lists, but aborts between pages without cancelling the in-flight RPC', async () => {
    const api = bridge(), client = new HostCatalogAdapter(api)
    api.catalogCharges = vi.fn(async request => ok({ total: 2, offset: request.offset,
      types: [{ ...charge, typeId: request.offset === 0 ? charge.typeId : 178 }] }))
    expect(await client.charges(gun.typeId)).toEqual({ status: 'available', value: [charge.typeId, 178] })
    const controller = new AbortController()
    let release!: (value: HostReply) => void
    api.catalogCharges = vi.fn(() => new Promise<HostReply>(resolve => { release = resolve }))
    const pending = client.charges(gun.typeId, controller.signal)
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    controller.abort()
    expect(api.catalogCharges).toHaveBeenCalledTimes(1)
    release(ok({ total: 2, offset: 0, types: [charge] }))
    await rejected
    expect(api.catalogCharges).toHaveBeenCalledTimes(1)
  })
  it('does not send requests for aborted searches or after metadata arrives for a superseded search', async () => {
    const api = bridge(), client = new HostCatalogAdapter(api), controller = new AbortController()
    controller.abort()
    await expect(client.search({ query: 'old', signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(api.engineInfo).not.toHaveBeenCalled()
    let release!: (value: HostReply) => void
    api.engineInfo = vi.fn(() => new Promise<HostReply>(resolve => { release = resolve }))
    const next = new AbortController()
    const pending = client.search({ query: 'old', signal: next.signal })
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    next.abort(); release(ok(info))
    await rejected
    expect(api.searchCatalog).not.toHaveBeenCalled()
    await expect(client.charges(gun.typeId, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(api.catalogCharges).not.toHaveBeenCalled()
  })
  it('discards an aborted page and never starts its continuation while a newer search succeeds', async () => {
    const api = bridge(), client = new HostCatalogAdapter(api), controller = new AbortController()
    let release!: (value: HostReply) => void
    api.searchCatalog = vi.fn(request => request.query === 'old'
      ? new Promise<HostReply>(resolve => { release = resolve })
      : Promise.resolve(ok({ total: 1, offset: 0, types: [gun] })))
    await client.info()
    const pending = client.search({ query: 'old', signal: controller.signal })
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    await vi.waitFor(() => expect(api.searchCatalog).toHaveBeenCalledTimes(1))
    controller.abort()
    expect((await client.search({ query: 'latest' })).items[0]?.typeId).toBe(gun.typeId)
    release(ok({ total: 1000, offset: 0, types: [gun] }))
    await rejected
    await expect(client.search({ query: 'old', offset: 1, signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(api.searchCatalog).toHaveBeenCalledTimes(2)
  })
  it('uses the raw Host offset when a charge page contains no name matches', async () => {
    const api = bridge(), client = new HostCatalogAdapter(api)
    api.catalogCharges = vi.fn(async request => ok({ total: 2, offset: request.offset,
      types: [request.offset === 0 ? { ...charge, typeId: 178, name: 'Carbonized Lead S' } : charge] }))
    const first = await client.search({ query: 'hail', filter: { moduleTypeId: gun.typeId } })
    expect(first.items).toEqual([])
    expect(first.nextOffset).toBe(1)
    expect(first.total).toBeUndefined() // Raw charge total is not the number of name matches.
    const second = await client.search({ query: 'hail', filter: { moduleTypeId: gun.typeId }, offset: first.nextOffset })
    expect(second.items[0]?.typeId).toBe(charge.typeId)
    expect(second.nextOffset).toBeUndefined()
  })
  it('keeps null racks and undeclared editing capabilities unavailable; empty charges remain a real empty list', async () => {
    const api = bridge(), client = new HostCatalogAdapter(api)
    api.catalogType = async () => ok({ type: gun, groupName: 'Projectile Weapon', rack: null, attributes: {}, requiredSkills: [] })
    api.catalogCharges = async () => ok({ total: 0, offset: 0, types: [] })
    expect((await client.rack(gun.typeId)).status).toBe('unavailable')
    expect(await client.charges(gun.typeId)).toEqual({ status: 'available', value: [] })
    for (const method of ['layout', 'states', 'acceptedStates'] as const) expect((await client[method](gun.typeId)).status).toBe('unavailable')
    expect(await client.inventory(gun.typeId)).toEqual({ status: 'available', value: 'cargo' })
    const filtered = await client.search({ query: '', filter: { rack: 'high', index: 0 } })
    expect(filtered.items).toEqual([]); expect(filtered.total).toBeUndefined()
  })
  it('bounds rack pages and metadata concurrency while preserving raw offsets, including empty matching pages', async () => {
    const api = bridge(), client = new HostCatalogAdapter(api)
    let inFlight = 0, maximum = 0
    api.searchCatalog = vi.fn(async request => ok({ total: 120, offset: request.offset,
      types: Array.from({ length: Math.min(request.limit!, 120 - request.offset!) }, (_, index) => ({ ...gun, typeId: 1000 + request.offset! + index })) }))
    api.catalogType = vi.fn(async ({ typeId }) => {
      maximum = Math.max(maximum, ++inFlight)
      await Promise.resolve()
      inFlight--
      return ok({ type: { ...gun, typeId }, groupName: 'Projectile Weapon', rack: typeId < 1050 ? 'med' : 'high', attributes: {}, requiredSkills: [] })
    })
    const filter = { rack: 'high' as const, index: 0 }
    const first = await client.search({ query: '', filter })
    expect(api.searchCatalog).toHaveBeenLastCalledWith({ query: '', prefix: false, offset: 0, limit: 50 })
    expect(first.items).toEqual([])
    expect(first.total).toBeUndefined()
    expect(first.nextOffset).toBe(50)
    const second = await client.search({ query: '', filter, offset: first.nextOffset })
    expect(second.items.map(item => item.typeId)).toEqual(Array.from({ length: 50 }, (_, index) => 1050 + index))
    expect(second.nextOffset).toBe(100)
    const third = await client.search({ query: '', filter, offset: second.nextOffset })
    expect(third.items).toHaveLength(20)
    expect(third.nextOffset).toBeUndefined()
    expect(maximum).toBe(1)
  })
  it('stops rack metadata requests after supersession without blocking a replacement search on the stale page', async () => {
    const api = bridge(), client = new HostCatalogAdapter(api), controller = new AbortController()
    let release!: (value: HostReply) => void
    const oldTypes = Array.from({ length: 50 }, (_, index) => ({ ...gun, typeId: 1000 + index }))
    api.searchCatalog = vi.fn(async request => ok({ total: request.query === '' ? 1000 : 1, offset: 0,
      types: request.query === '' ? oldTypes : [gun] }))
    api.catalogType = vi.fn(({ typeId }) => typeId === 1000
      ? new Promise<HostReply>(resolve => { release = resolve })
      : Promise.resolve(ok({ type: { ...gun, typeId }, groupName: 'Projectile Weapon', rack: 'high', attributes: {}, requiredSkills: [] })))
    const filter = { rack: 'high' as const, index: 0 }
    const pending = client.search({ query: '', filter, signal: controller.signal })
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    await vi.waitFor(() => expect(api.catalogType).toHaveBeenCalledTimes(1))
    controller.abort()
    expect((await client.search({ query: 'latest', filter })).items[0]?.typeId).toBe(gun.typeId)
    release(ok({ type: oldTypes[0], groupName: 'Projectile Weapon', rack: 'high', attributes: {}, requiredSkills: [] }))
    await rejected
    expect(api.catalogType).toHaveBeenCalledTimes(2) // One stale RPC and the replacement only, never the other 49.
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
