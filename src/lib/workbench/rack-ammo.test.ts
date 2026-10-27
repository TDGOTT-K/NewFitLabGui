import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { WorkbenchStore } from './store.svelte'
import { personalLibrary } from '../library/personal.svelte'
import type { Availability, CatalogClient } from '../catalog/types'
import type { ModuleState } from '../engine/types'

beforeEach(() => vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() }))
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); Object.defineProperty(personalLibrary, 'bridge', { value: undefined, configurable: true }) })

function prepared() {
  const store = new WorkbenchStore()
  store.fitting.input.modules = [
    { rack: 'high', index: 0, typeId: 42, state: 'active', chargeTypeId: 99 },
    { rack: 'high', index: 1, typeId: 43, state: 'offline', chargeTypeId: 100 },
    { rack: 'high', index: 2, typeId: 44, state: 'online', chargeTypeId: null },
    { rack: 'med', index: 0, typeId: 45, state: 'online', chargeTypeId: 99 },
  ]
  store.fitting.cargo = [{ typeId: 99, count: 7 }, { typeId: 99, count: 2 }]
  store.fitting.drones = [{ typeId: 123, index: 0, count: 3, active: 1 }]
  store.fitting.input.skills = { defaultLevel: 0, levels: { 3300: 5 } }
  return store
}

it('removes only loaded ammo in one rack as one complete undoable draft, without requiring catalog or engine availability', () => {
  const store = prepared(), before = structuredClone(store.snapshot())
  store.removeRackAmmo('high')
  const after = structuredClone(store.snapshot())
  expect(after).toEqual({ ...before, fitting: { ...before.fitting, input: { ...before.fitting.input,
    modules: before.fitting.input.modules.map(m => {
      if (m.rack !== 'high' || m.chargeTypeId == null) return m
      const { chargeTypeId: _ammo, ...module } = m; return module
    }) } } })
  expect(store.past).toHaveLength(1)
  expect(store.dirty).toBe(true)
  store.undo(); expect(store.snapshot()).toEqual(before)
  store.redo(); expect(store.snapshot()).toEqual(after)
})

it('keeps empty and unloaded racks inert, including redo and revision', () => {
  const store = prepared()
  store.removeRackAmmo('high'); store.removeRackAmmo('med'); store.undo()
  const before = structuredClone({ snapshot: store.snapshot(), past: store.past, future: store.future, revision: store.revision })
  store.removeRackAmmo('low'); store.removeRackAmmo('high')
  expect({ snapshot: store.snapshot(), past: store.past, future: store.future, revision: store.revision }).toEqual(before)
})

it.each([false, true])('orders ammo removal behind a pending state change; cancellation=%s retires both and ignores late metadata', async cancel => {
  const store = prepared()
  let release!: (value: Availability<ModuleState[]>) => void
  const lookup = vi.fn(() => new Promise<Availability<ModuleState[]>>(resolve => { release = resolve }))
  store.catalogClient = { states: lookup } as unknown as CatalogClient
  const pending = store.setModuleState(store.fitting.input.modules[0]!, 'online')
  await vi.waitFor(() => expect(lookup).toHaveBeenCalled())
  store.removeRackAmmo('high')
  expect(store.fitting.input.modules[0]!.chargeTypeId).toBe(99)
  if (cancel) store.undo()
  release({ status: 'available', value: ['online', 'active'] }); await pending
  await vi.waitFor(() => expect(store.past).toHaveLength(cancel ? 0 : 2))
  if (cancel) {
    expect(store.fitting.input.modules[0]!).toMatchObject({ state: 'active', chargeTypeId: 99 })
    expect(store.past).toHaveLength(0)
  } else {
    expect(store.fitting.input.modules[0]!).toEqual({ rack: 'high', index: 0, typeId: 42, state: 'online' })
    expect(store.past).toHaveLength(2)
    store.undo(); expect(store.fitting.input.modules[0]!).toMatchObject({ state: 'online', chargeTypeId: 99 })
    store.undo(); expect(store.fitting.input.modules[0]!).toMatchObject({ state: 'active', chargeTypeId: 99 })
  }
})
