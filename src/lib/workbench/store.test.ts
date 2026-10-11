import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Availability, CatalogClient, CatalogItem, FittingLayout } from '../catalog/types'
import type { ModuleState, Rack } from '../engine/types'
import { exampleFits } from '../library/model'
import { metadata } from './drafts'
import { WorkbenchStore } from './store.svelte'

const available = <T>(value: T): Availability<T> => ({ status: 'available', value })
const item = (typeId: number) => available<CatalogItem>({ typeId, name: 'Synthetic', englishName: 'Synthetic', groupId: 0, path: [] })
const catalog: CatalogClient = {
  search: async () => ({ items: [], source: 'engine' }),
  type: async typeId => item(typeId),
  rack: async () => available<Rack>('med'),
  charges: async () => available([99]),
  requirements: async () => available([]),
  layout: async () => available<FittingLayout>({ source: 'engine', racks: { high: 0, med: 3, low: 0, rig: 0, sub: 0 } }),
  states: async () => available<ModuleState[]>(['offline', 'online', 'active']),
}
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
const cargo = (typeId: number) => ({ typeId, gesture: 'keyboard' as const, target: { bay: 'cargo' as const } })
const moduleRequest = (typeId = 42) => ({ typeId, gesture: 'keyboard' as const, target: null })
function delayedCatalog(store: WorkbenchStore) {
  const first = deferred<Availability<CatalogItem>>()
  const second = deferred<Availability<CatalogItem>>()
  const type = vi.fn((typeId: number) => typeId === 42 ? first.promise : second.promise)
  store.catalogClient = { ...catalog, type }
  return { first, second, type }
}

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
})
afterEach(() => vi.unstubAllGlobals())

describe('ordered workbench edits', () => {
  it('keeps two overlapping cargo adds in request order even when the second metadata is ready first; undo/redo steps separately', async () => {
    const store = new WorkbenchStore()
    const { first, second, type } = delayedCatalog(store)
    const one = store.requestEquipmentEdit(cargo(42))
    const two = store.requestEquipmentEdit(cargo(43))
    await vi.waitFor(() => expect(type).toHaveBeenCalledWith(42))
    expect(type).not.toHaveBeenCalledWith(43)
    second.resolve(item(43))
    expect(store.fitting.cargo).toEqual([])
    first.resolve(item(42))
    await Promise.all([one, two])
    expect(store.fitting.cargo).toEqual([{ typeId: 42, count: 1 }, { typeId: 43, count: 1 }])
    expect(store.past).toHaveLength(2)
    store.undo()
    expect(store.fitting.cargo).toEqual([{ typeId: 42, count: 1 }])
    store.undo()
    expect(store.fitting.cargo).toEqual([])
    store.redo(); store.redo()
    expect(store.fitting.cargo.map(entry => entry.typeId)).toEqual([42, 43])
  })

  it('retains a rename during a pending install and undoes each committed edit independently', async () => {
    const store = new WorkbenchStore(), originalName = store.fit.name
    const { first, type } = delayedCatalog(store)
    const install = store.requestEquipmentEdit(moduleRequest())
    await vi.waitFor(() => expect(type).toHaveBeenCalled())
    store.edit({ ...metadata(store.fit), name: 'Renamed' }, '已重命名')
    first.resolve(item(42)); await install
    expect(store.fit.name).toBe('Renamed')
    expect(store.fitting.input.modules).toEqual([{ typeId: 42, rack: 'med', index: 0, state: 'online' }])
    store.undo()
    expect(store.fit.name).toBe('Renamed')
    expect(store.fitting.input.modules).toEqual([])
    store.undo()
    expect(store.fit.name).toBe(originalName)
  })

  it('applies a rack state change after a pending install, including the newly installed module, as one undo step', async () => {
    const store = new WorkbenchStore()
    store.catalogClient = catalog
    await store.requestEquipmentEdit(moduleRequest(41))
    const { first, type } = delayedCatalog(store)
    const install = store.requestEquipmentEdit(moduleRequest())
    await vi.waitFor(() => expect(type).toHaveBeenCalled())
    const rack = store.setRackState('med', 'active')
    first.resolve(item(42)); await Promise.all([install, rack])
    expect(store.fitting.input.modules.map(module => [module.typeId, module.state])).toEqual([[41, 'active'], [42, 'active']])
    store.undo()
    expect(store.fitting.input.modules.map(module => module.state)).toEqual(['online', 'online'])
    store.undo()
    expect(store.fitting.input.modules.map(module => module.typeId)).toEqual([41])
  })

  it('queues removals behind module-state lookups and keeps their history separate', async () => {
    const store = new WorkbenchStore()
    store.catalogClient = catalog
    await store.requestEquipmentEdit(moduleRequest())
    const states = deferred<Availability<ModuleState[]>>()
    const lookup = vi.fn(() => states.promise)
    store.catalogClient = { ...catalog, states: lookup }
    const state = store.setModuleState(store.fitting.input.modules[0]!, 'active')
    await vi.waitFor(() => expect(lookup).toHaveBeenCalled())
    store.removeEquipment({ rack: 'med', index: 0 })
    states.resolve(available(['online', 'active'])); await state
    await vi.waitFor(() => expect(store.fitting.input.modules).toEqual([]))
    store.undo()
    expect(store.fitting.input.modules[0]?.state).toBe('active')
    store.undo()
    expect(store.fitting.input.modules[0]?.state).toBe('online')
  })

  it('applies a quantity edit to the latest inventory after a pending add', async () => {
    const store = new WorkbenchStore()
    store.catalogClient = catalog
    await store.requestEquipmentEdit(cargo(42))
    const { first, type } = delayedCatalog(store)
    const add = store.requestEquipmentEdit(cargo(42))
    await vi.waitFor(() => expect(type).toHaveBeenCalled())
    store.editInventory('cargo', 42, 7)
    first.resolve(item(42)); await add
    await vi.waitFor(() => expect(store.fitting.cargo).toEqual([{ typeId: 42, count: 7 }]))
    store.undo()
    expect(store.fitting.cargo).toEqual([{ typeId: 42, count: 2 }])
    store.undo()
    expect(store.fitting.cargo).toEqual([{ typeId: 42, count: 1 }])
  })

  it('captures a queued install target at request time, not when selection later changes', async () => {
    const store = new WorkbenchStore()
    const { first, second } = delayedCatalog(store)
    const add = store.requestEquipmentEdit(cargo(42))
    store.selectedTarget = { rack: 'med', index: 1 }
    const install = store.requestEquipmentEdit(moduleRequest(43))
    store.selectedTarget = { rack: 'med', index: 2 }
    first.resolve(item(42)); second.resolve(item(43))
    await Promise.all([add, install])
    expect(store.fitting.input.modules[0]?.index).toBe(1)
  })

  it('reports a failed lookup and continues the queue without adding a failed undo step', async () => {
    const store = new WorkbenchStore()
    const { first, second, type } = delayedCatalog(store)
    const one = store.requestEquipmentEdit(cargo(42))
    const two = store.requestEquipmentEdit(cargo(43))
    await vi.waitFor(() => expect(type).toHaveBeenCalledWith(42))
    first.reject(new Error('目录失败；装配未修改'))
    await one
    expect(store.message).toContain('目录失败')
    second.resolve(item(43)); await two
    expect(store.fitting.cargo).toEqual([{ typeId: 43, count: 1 }])
    expect(store.past).toHaveLength(1)
  })

  it('undo cancels a pending install while still undoing the last committed rename; late failures cannot replace the cancellation status', async () => {
    const store = new WorkbenchStore(), originalName = store.fit.name
    store.edit({ ...metadata(store.fit), name: 'Renamed' }, '已重命名')
    const { first, type } = delayedCatalog(store)
    const install = store.requestEquipmentEdit(moduleRequest())
    await vi.waitFor(() => expect(type).toHaveBeenCalled())
    store.undo(); await install
    expect(store.fit.name).toBe(originalName)
    expect(store.message).toBe('已撤销编辑 · 待处理装备编辑已取消')
    first.reject(new Error('Late catalog failure'))
    await Promise.resolve(); await Promise.resolve()
    expect(store.fitting.input.modules).toEqual([])
    expect(store.message).toBe('已撤销编辑 · 待处理装备编辑已取消')
    store.redo()
    expect(store.fit.name).toBe('Renamed')
    expect(store.fitting.input.modules).toEqual([])
  })

  it('keeps rack changes atomic when one module lacks the requested state, then continues with the next edit', async () => {
    const store = new WorkbenchStore()
    store.catalogClient = catalog
    await store.requestEquipmentEdit(moduleRequest(41))
    await store.requestEquipmentEdit(moduleRequest(42))
    store.catalogClient = { ...catalog, states: async typeId => available<ModuleState[]>(typeId === 42 ? ['online'] : ['online', 'active']) }
    const state = store.setRackState('med', 'active')
    const add = store.requestEquipmentEdit(cargo(99))
    await state
    expect(store.message).toContain('目录未声明')
    expect(store.fitting.input.modules.map(module => module.state)).toEqual(['online', 'online'])
    await add
    expect(store.past).toHaveLength(3)
    expect(store.fitting.cargo).toEqual([{ typeId: 99, count: 1 }])
  })

  it.each(['undo', 'open', 'catalog', 'leave'] as const)('explicit %s cancels active and queued edits, reports it, and does not wait for the old client', async action => {
    const store = new WorkbenchStore()
    const { first, second, type } = delayedCatalog(store)
    const one = store.requestEquipmentEdit(cargo(42))
    const two = store.requestEquipmentEdit(cargo(43))
    await vi.waitFor(() => expect(type).toHaveBeenCalledWith(42))
    if (action === 'undo') store.undo() // Must also cancel when no committed undo history exists.
    if (action === 'open') store.open({ ...exampleFits[0]!, id: 'another-fixture' })
    if (action === 'catalog') store.catalogClient = catalog
    if (action === 'leave') store.cancelPending()
    await Promise.all([one, two])
    expect(store.message).toContain('待处理装备编辑已取消')
    expect(type).not.toHaveBeenCalledWith(43)
    store.catalogClient = catalog
    await store.requestEquipmentEdit(cargo(44))
    first.resolve(item(42)); second.resolve(item(43))
    await Promise.resolve(); await Promise.resolve()
    expect(store.fitting.cargo).toEqual([{ typeId: 44, count: 1 }])
    expect(store.past).toHaveLength(1)
  })

  it.each(['undo', 'redo', 'open'] as const)('%s preserves cancellation and storage-failure notices together when GUI persistence is blocked', async action => {
    const store = new WorkbenchStore()
    store.edit({ ...metadata(store.fit), name: 'Renamed' }, '已重命名')
    if (action === 'redo') store.undo()
    const { first, type } = delayedCatalog(store)
    const install = store.requestEquipmentEdit(moduleRequest())
    await vi.waitFor(() => expect(type).toHaveBeenCalled())
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error('blocked') } })
    if (action === 'open') store.open({ ...exampleFits[0]!, id: 'another-fixture' })
    else store[action]()
    await install
    expect(store.message).toContain('草稿存储失败')
    expect(store.message).toContain('待处理装备编辑已取消')
    first.resolve(item(42))
    await Promise.resolve(); await Promise.resolve()
    expect(store.fitting.input.modules).toEqual([])
  })
})
