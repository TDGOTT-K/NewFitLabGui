import { describe, expect, it } from 'vitest'
import { DisplayCatalogAdapter } from '../catalog/adapter'
import type { Availability, CatalogClient, FittingLayout } from '../catalog/types'
import type { ModuleState, Rack } from '../engine/types'
import { changeRackState, changeState, emptyFitting, engineInput, filterTarget, install, remove, transferInstalled } from './fitting'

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

describe('source-aware fitting destinations (synthetic declarations)', () => {
  const left = { rack: 'med', index: 0 } as const, right = { ...left, index: 1 }, empty = { ...left, index: 2 }
  const ammo = { ...left, ammo: true }
  const client: CatalogClient = {
    ...catalog,
    layout: async () => available<FittingLayout>({ source: 'engine', racks: { high: 1, med: 3, low: 0, rig: 0, sub: 0 } }),
    rack: async id => id >= 90 ? { status: 'unavailable', reason: 'no rack' } : available<Rack>('med'),
    charges: async id => available(id === 44 ? [98] : [98, 99]),
    states: async id => available<ModuleState[]>(id === 44 ? ['online'] : ['offline', 'online', 'active']),
  }
  function draft() {
    const fit = emptyFitting(587)
    fit.input.modules = [
      { ...left, typeId: 42, state: 'active', chargeTypeId: 99 },
      { ...right, typeId: 43, state: 'offline', chargeTypeId: 98 },
    ]
    fit.input.implants = [7]
    fit.input.boosters = [8]
    fit.input.skills.levels[5] = 3
    fit.cargo = [{ typeId: 99, count: 4 }]
    fit.drones = [{ typeId: 6, index: 0, count: 2, active: 1 }]
    return fit
  }

  it('swaps complete modules at fixed keys, moves to a hole and unloads only the source', async () => {
    const fit = draft(), [a, b] = fit.input.modules
    const swapped = await transferInstalled(fit, client, left, right)
    expect(swapped).toEqual({ ...fit, input: { ...fit.input, modules: [{ ...b, ...left }, { ...a, ...right }] } })
    const moved = await transferInstalled(swapped, client, right, empty)
    expect(moved.input.modules).toEqual([{ ...b, ...left }, { ...a, ...empty }])
    const unloaded = await transferInstalled(moved, client, empty, 'browser')
    expect(unloaded.input.modules).toEqual([{ ...b, ...left }])
    expect(await transferInstalled(fit, client, left, left)).toEqual(fit)
    await expect(transferInstalled(fit, { ...client, rack: async id => available<Rack>(id === 43 ? 'high' : 'med') },
      left, right)).rejects.toMatchObject({ message: 'fitting.rackMismatch' })
    await expect(transferInstalled(fit, client, left, { ...right, ammo: true })).rejects.toMatchObject({ message: 'fitting.incompatibleAmmo' })
    expect(fit).toEqual(draft())
  })

  it('checks the return charge as well and preserves empty versus null', async () => {
    const fit = draft()
    const swapped = await transferInstalled(fit, client, ammo, right)
    expect(swapped.input.modules).toEqual(fit.input.modules.map((m, i) => ({ ...m, chargeTypeId: i ? 99 : 98 })))
    const unloaded = await transferInstalled(fit, client, ammo, 'browser')
    expect(unloaded.input.modules[0]).toEqual({ ...left, typeId: 42, state: 'active' })
    const back = await transferInstalled(unloaded, client, { ...right, ammo: true }, ammo)
    expect(back.input.modules[0]?.chargeTypeId).toBe(98)
    expect(back.input.modules[1]).not.toHaveProperty('chargeTypeId')
    unloaded.input.modules[0]!.chargeTypeId = null
    expect((await transferInstalled(unloaded, client, { ...right, ammo: true }, ammo)).input.modules[1]?.chargeTypeId).toBeNull()
    for (const blocked of [42, 43]) {
      const limited = { ...client, charges: async (id: number) => available(id === blocked ? [id === 42 ? 99 : 98] : [98, 99]) }
      await expect(transferInstalled(fit, limited, ammo, right)).rejects.toMatchObject({ message: 'fitting.incompatibleAmmo' })
    }
    expect(fit).toEqual(draft())
  })

  it('distinguishes replacement, first empty, explicit charge and all compatible, atomically', async () => {
    const fit = draft()
    expect((await install(fit, client, 43, left)).input.modules[0]).toEqual({ ...fit.input.modules[0], typeId: 43 })
    const replaced = await install(fit, client, 44, left)
    expect(replaced.input.modules[0]).toEqual({ ...left, typeId: 44, state: 'online' })
    const full = await install(replaced, client, 42, 'ship')
    expect(full.input.modules).toEqual([...replaced.input.modules, { ...empty, typeId: 42, state: 'online' }])
    await expect(install(full, client, 43, 'ship')).rejects.toMatchObject({ message: 'fitting.noEmptySlot' })
    expect((await install(full, client, 99, right)).input.modules.map(m => m.chargeTypeId)).toEqual([undefined, 99, undefined])
    expect((await install(full, client, 99, 'ship')).input.modules.map(m => m.chargeTypeId)).toEqual([undefined, 99, 99])
    const before = structuredClone(full)
    await expect(install(full, { ...client, charges: async id => id === 42 ?
      { status: 'unavailable' as const, reason: 'missing' } : available([99]) }, 99, 'ship')).rejects.toMatchObject({ message: 'fitting.catalogUnavailable' })
    expect(full).toEqual(before)
    expect(fit).toEqual(draft())
  })

  it('treats the activation selection as a preference, never as a batch destination', async () => {
    const fit = draft()
    const selected = await install(fit, client, 98, ammo, true)
    expect(selected.input.modules[0]?.chargeTypeId).toBe(98)
    const otherRack = { rack: 'high', index: 0 } as const
    const added = await install(selected, client, 44, otherRack, true)
    expect(added.input.modules[2]).toMatchObject(empty)
    const first = await install(added, client, 99, { ...empty, ammo: true }, true)
    expect(first.input.modules.map(m => m.chargeTypeId)).toEqual([99, 98, undefined])
    await expect(install(added, client, 99, { ...empty, ammo: true })).rejects.toMatchObject({ message: 'fitting.incompatibleAmmo' })
  })

  it.each(['loadedCharges', 'mutation', 'crystal', 'unknown'])('never flattens %s on replace, swap or unload', async key => {
    const fit = draft()
    Object.assign(fit.input.modules[0]!, { [key]: 1 })
    const before = structuredClone(fit)
    for (const action of [() => install(fit, client, 44, left), () => transferInstalled(fit, client, left, right),
      () => transferInstalled(fit, client, ammo, 'browser')]) {
      await expect(action()).rejects.toMatchObject({ message: 'fitting.transferUnavailable' })
    }
    expect(fit).toEqual(before)
  })
})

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
    const replaced = await install(next, catalog, 43, { rack: 'med', index: 1 })
    expect(replaced.input.modules).toEqual([{ rack: 'med', index: 1, typeId: 43, state: 'online' }])
    expect(next.input.modules[0]?.typeId).toBe(42)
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
