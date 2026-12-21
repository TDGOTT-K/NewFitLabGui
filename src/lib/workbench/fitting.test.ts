import { describe, expect, it } from 'vitest'
import { DisplayCatalogAdapter } from '../catalog/adapter'
import type { Availability, CatalogClient, FittingLayout } from '../catalog/types'
import type { ModuleState, Rack } from '../engine/types'
import { showDroneBay } from './stats'
import { changeRackState, changeState, emptyFitting, engineInput, filterTarget, install, remove } from './fitting'

const available = <T>(value: T): Availability<T> => ({ status: 'available', value })
// Intentionally synthetic: UI trusts supplied catalog metadata, not EVE IDs/names/rules.
const catalog: CatalogClient = {
  search: async () => ({ items: [], source: 'engine' }),
  type: async typeId => available({ typeId, name: 'Synthetic', englishName: 'Synthetic', groupId: 0, path: [] }),
  rack: async () => available<Rack>('med'),
  charges: async () => available([99]),
  requirements: async () => available([]),
  layout: async () => available<FittingLayout>({ source: 'engine', racks: { high: 1, med: 2, low: 0, rig: 0, sub: 0 } }),
  states: async () => available<ModuleState[]>(['offline', 'online', 'active']),
  inventory: async () => available('drone'),
}

describe('catalog-driven GUI fitting edits', () => {
  it('keeps unavailable catalog reasons opaque and preserves rejection inputs at every capability seam', async () => {
    const unavailable = { status: 'unavailable' as const, reason: 'private provider text {name} <b>$&' }
    const original = await install(emptyFitting(587), catalog, 42, null)
    const before = structuredClone(original)
    for (const client of [
      { ...catalog, type: async () => unavailable },
      { ...catalog, rack: async () => unavailable },
      { ...catalog, layout: async () => unavailable },
      { ...catalog, states: async () => unavailable },
      { ...catalog, layout: async () => available({ source: 'engine' as const, racks: { high: 1, med: null, low: 0, rig: 0, sub: 0 } }) },
    ]) {
      await expect(install(original, client, 43, null)).rejects.toMatchObject({ message: 'fitting.catalogUnavailable',
        diagnostic: { key: 'fitting.catalogUnavailable', params: {} } })
      expect(original).toEqual(before)
    }
    await expect(install(original, { ...catalog, charges: async () => unavailable }, 99, { rack: 'med', index: 0, ammo: true })).rejects.toMatchObject({ diagnostic: { key: 'fitting.catalogUnavailable' } })
    await expect(install(original, { ...catalog, inventory: async () => unavailable }, 123, { bay: 'drone' })).rejects.toMatchObject({ diagnostic: { key: 'fitting.catalogUnavailable' } })
    await expect(changeState(original, { ...catalog, acceptedStates: async () => unavailable }, original.input.modules[0]!, 'active')).rejects.toMatchObject({ diagnostic: { key: 'fitting.catalogUnavailable' } })
    expect(original).toEqual(before)
  })
  it('preserves inventory limits, declared subsystem restrictions and explicit slot admission', async () => {
    const state = emptyFitting(587)
    state.drones = [{ typeId: 123, index: 0, count: 100000, active: 0 }]
    state.cargo = [{ typeId: 99, count: 100000 }]
    const before = structuredClone(state)
    for (const [typeId, bay] of [[123, 'drone'], [99, 'cargo']] as const) {
      await expect(install(state, catalog, typeId, { bay })).rejects.toMatchObject({ diagnostic: { key: 'fitting.inventoryLimit', params: {} } })
    }
    for (const index of [NaN, 0.5, -1, 3]) await expect(install(state, catalog, 42, { rack: 'med', index })).rejects.toMatchObject({ diagnostic: { key: 'fitting.noSlot', params: {} } })
    await expect(install(state, { ...catalog, rack: async () => available('sub' as const), layout: async () => available({ source: 'engine',
      racks: { high: 0, med: 0, low: 0, rig: 0, sub: 1 }, unsupported: ['subsystem.contributions'] }) }, 42, null)).rejects.toMatchObject({ diagnostic: { key: 'fitting.catalogUnavailable' } })
    expect(state).toEqual(before)
  })
  it('installs using rack/index/state and counts empty slots; input is immutable', async () => {
    const original = emptyFitting(587)
    const next = await install(original, catalog, 42, { rack: 'med', index: 1 })
    expect(next.input.modules).toEqual([{ rack: 'med', index: 1, typeId: 42, state: 'online' }])
    expect(original.input.modules).toEqual([])
    const filled = await install(next, catalog, 43, null)
    expect(filled.input.modules[1]?.index).toBe(0)
    await expect(install(filled, catalog, 44, null)).rejects.toMatchObject({ diagnostic: { key: 'fitting.noSlot', params: {} } })
    await expect(install(next, catalog, 42, { rack: 'high', index: 0 })).rejects.toMatchObject({ diagnostic: { key: 'fitting.rackMismatch', params: {} } })
    await expect(install(next, catalog, 42, { rack: 'med', index: 1 })).rejects.toMatchObject({ diagnostic: { key: 'fitting.occupied', params: {} } })
    await expect(install(original, catalog, 42, { rack: 'med', index: -1 })).rejects.toMatchObject({ diagnostic: { key: 'fitting.noSlot', params: {} } })
    await expect(install(original, catalog, 42, { rack: 'med', index: 2 })).rejects.toMatchObject({ diagnostic: { key: 'fitting.noSlot', params: {} } })
  })
  it('associates only catalog-compatible charges and removes them with the module', async () => {
    const module = await install(emptyFitting(587), catalog, 42, null)
    const target = { rack: 'med' as const, index: 0, ammo: true }
    const loaded = await install(module, catalog, 99, target)
    expect(loaded.input.modules[0]?.chargeTypeId).toBe(99)
    await expect(install(module, catalog, 100, target)).rejects.toMatchObject({ diagnostic: { key: 'fitting.incompatibleAmmo', params: {} } })
    expect(remove(loaded, target).input.modules).toEqual(module.input.modules)
    expect(remove(loaded, { rack: 'med', index: 0 }).input.modules).toEqual([])
    await expect(install(emptyFitting(587), catalog, 99, target)).rejects.toMatchObject({ diagnostic: { key: 'fitting.emptyAmmo', params: {} } })
  })
  it('accepts only states declared by the catalog and keeps unavailable data unavailable', async () => {
    const state = await install(emptyFitting(587), catalog, 42, null)
    expect((await changeState(state, catalog, state.input.modules[0]!, 'active')).input.modules[0]?.state).toBe('active')
    await expect(changeState(state, catalog, state.input.modules[0]!, 'overload')).rejects.toMatchObject({ diagnostic: { key: 'fitting.unsupportedState', params: {} } })
    await expect(install(emptyFitting(587), new DisplayCatalogAdapter(), 519, null)).rejects.toMatchObject({ diagnostic: { key: 'fitting.catalogUnavailable', params: {} } })
    await expect(install(emptyFitting(587), { ...catalog, layout: undefined }, 42, null)).rejects.toMatchObject({ diagnostic: { key: 'fitting.catalogUnavailable', params: {} } })
    await expect(install(emptyFitting(587), { ...catalog, states: undefined }, 42, null)).rejects.toMatchObject({ diagnostic: { key: 'fitting.catalogUnavailable', params: {} } })
    await expect(install(emptyFitting(587), { ...catalog, layout: async () => available({ source: 'display-fixture', racks: { high: 1, med: 2, low: 0, rig: 0, sub: 0 } }) }, 42, null)).rejects.toMatchObject({ diagnostic: { key: 'fitting.catalogUnavailable', params: {} } })
  })
  it('changes only declared, differing rack members even when wire admission is broader', async () => {
    const state = emptyFitting(587)
    state.input.modules = [
      { rack: 'med', index: 0, typeId: 42, state: 'online', chargeTypeId: 99 },
      { rack: 'med', index: 1, typeId: 43, state: 'online' },
      { rack: 'med', index: 2, typeId: 42, state: 'active' },
      { rack: 'high', index: 0, typeId: 42, state: 'online' },
    ]
    state.drones = [{ typeId: 123, index: 0, count: 2, active: 1 }]
    state.cargo = [{ typeId: 99, count: 7 }, { typeId: 99, count: 8 }]
    const before = structuredClone(state), admissions: number[] = []
    const next = await changeRackState(state, { ...catalog,
      states: async id => available(id === 42 ? ['offline', 'online', 'active'] : ['offline', 'online']),
      acceptedStates: async id => { admissions.push(id); return available(['offline', 'online', 'active', 'overload']) },
    }, 'med', 'active')
    expect(next).toEqual({ ...before, input: { ...before.input, modules: before.input.modules.map((module, index) =>
      index === 0 ? { ...module, state: 'active' } : module) } })
    expect(admissions).toEqual([42])
    expect(state).toEqual(before)
  })
  it('preserves a batch atomically when capability or admission is unknown, rejected, or fails', async () => {
    const state = emptyFitting(587)
    state.input.modules = [0, 1].map(index => ({ rack: 'med', index, typeId: 42 + index, state: 'online' }))
    const before = structuredClone(state)
    const unavailable = { status: 'unavailable' as const, reason: 'Synthetic missing capability' }
    for (const client of [
      { ...catalog, states: undefined },
      { ...catalog, states: async (id: number) => id === 43 ? unavailable : available<ModuleState[]>(['online', 'active']) },
      { ...catalog, acceptedStates: async (id: number) => id === 43 ? unavailable : available<ModuleState[]>(['online', 'active']) },
      { ...catalog, acceptedStates: async (id: number) => available<ModuleState[]>(id === 43 ? ['online'] : ['online', 'active']) },
      { ...catalog, acceptedStates: async (id: number) => { if (id === 43) throw new Error('Synthetic failed lookup'); return available<ModuleState[]>(['active']) } },
    ]) {
      await expect(changeRackState(state, client, 'med', 'active')).rejects.toThrow()
      expect(state).toEqual(before)
    }
  })
  it('does not admit empty, current or explicitly ineligible subsets or non-module racks', async () => {
    const state = emptyFitting(587), calls: number[] = []
    state.input.modules = [{ rack: 'med', index: 0, typeId: 42, state: 'online' },
      { rack: 'rig', index: 0, typeId: 43, state: 'online' }]
    const client = { ...catalog, states: async () => available<ModuleState[]>(['offline', 'online']),
      acceptedStates: async (id: number) => { calls.push(id); return available<ModuleState[]>(['online', 'active']) } }
    for (const [rack, value] of [['med', 'online'], ['med', 'active'], ['high', 'active'], ['rig', 'active'], ['sub', 'offline']] as const) {
      expect(await changeRackState(state, client, rack, value)).toEqual(state)
    }
    expect(calls).toEqual([])
  })
  it('uses an eligible group, then appends an inactive group without normalizing native rows', async () => {
    const state = emptyFitting(587)
    state.drones = [{ index: 2, typeId: 123, count: 7, active: 6 }, { index: 8, typeId: 123, count: 4, active: 3 }]
    const filled = await install(state, catalog, 123, { bay: 'drone' })
    const added = await install(filled, catalog, 123, { bay: 'drone' })
    expect(added.drones).toEqual([state.drones[0], { index: 8, typeId: 123, count: 5, active: 3 },
      { index: 3, typeId: 123, count: 1, active: 0 }])
    expect(state.drones[1]!.count).toBe(4)
  })

  it('hides an empty bay only with two known zero totals from the current report', () => {
    const capacity = 'drone.bay_m3', bandwidth = 'drone.bandwidth_total_mbit_s'
    const zero = { issues: [], items: {}, stats: { [capacity]: 0, [bandwidth]: 0 } }
    expect(showDroneBay(zero, [])).toBe(false)
    expect(showDroneBay(zero, [{ index: 0, typeId: 123, count: 1, active: 0 }])).toBe(true)
    expect(showDroneBay(null, [])).toBe(true)
    for (const key of [capacity, bandwidth]) {
      expect(showDroneBay({ ...zero, stats: { [key]: 0 } }, [])).toBe(true)
      expect(showDroneBay({ ...zero, stats: { ...zero.stats, [key]: 1 } }, [])).toBe(true)
      expect(showDroneBay({ ...zero, unsupported: [key] }, [])).toBe(true)
    }
  })

  it('keeps GUI inventories separate and projects drones and ordered cargo into the Host fit', async () => {
    let state = await install(emptyFitting(587), catalog, 123, { bay: 'drone' })
    state = await install(state, catalog, 123, { bay: 'drone' })
    state = await install(state, catalog, 99, { bay: 'cargo' })
    expect(state.drones).toEqual([{ index: 0, typeId: 123, count: 2, active: 0 }])
    expect(state.cargo).toEqual([{ typeId: 99, count: 1 }])
    const input = engineInput(state)
    expect(input.drones).toEqual(state.drones)
    expect(input.modules).toEqual([])
    expect(input.cargo).toEqual([{ typeId: 99, quantity: 1 }])
    input.drones[0]!.count = 999
    expect(state.drones[0]?.count).toBe(2)
    await expect(install(state, { ...catalog, inventory: async () => available('cargo') }, 99, { bay: 'drone' })).rejects.toMatchObject({ diagnostic: { key: 'fitting.notDrone', params: {} } })
  })
  it('preserves explicit ammo/bay selection and never treats a category as a rack', () => {
    expect(filterTarget({ moduleTypeId: 42, rack: 'med', index: 1 }, null)).toEqual({ rack: 'med', index: 1, ammo: true })
    expect(filterTarget({ moduleTypeId: 42 }, null)).toBeNull()
    expect(filterTarget({ bay: 'drone' }, null)).toEqual({ bay: 'drone' })
    expect(filterTarget({ path: ['High Slots'] }, null)).toBeNull()
  })
})
