import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Availability, CatalogClient, CatalogItem } from '../catalog/types'
import { personalLibrary, type PersonalFit } from '../library/personal.svelte'
import fixture from '../../../reference/fixture.json'
import { WorkbenchStore } from './store.svelte'

const originalCargo = () => [{ typeId: 42, count: 2 }, { typeId: 42, count: 7 }]
const requestCargo = (rows: ReturnType<typeof originalCargo>) => rows.map(row => ({ typeId: row.typeId, quantity: row.count }))
const droneRows = () => [{ typeId: 42, index: 0, count: 2, active: 1 }, { typeId: 42, index: 1, count: 4, active: 3 }]
function personalCargo(drones: ReturnType<typeof droneRows> = []) {
  Object.defineProperty(personalLibrary, 'bridge', { value: {}, configurable: true })
  vi.spyOn(personalLibrary, 'select').mockResolvedValue(true)
  const save = vi.spyOn(personalLibrary, 'save').mockResolvedValue(true)
  // Synthetic GUI record only; no filesystem, native bridge or user library.
  const source: PersonalFit = {
    id: 'personal-12345678-1234-1234-1234-123456789abc', name: 'Duplicate cargo fixture', tags: [], notes: '', characterName: '',
    request: { schemaVersion: 'fit-eval-v1', hullTypeId: fixture.fits[0]!.shipId,
      modules: [], drones, implants: [], boosters: [], skills: { defaultLevel: 0, levels: {} }, cargo: requestCargo(originalCargo()) },
  }
  const store = new WorkbenchStore()
  store.openPersonal(source)
  return { store, save, source }
}
function delayedAdd(store: WorkbenchStore) {
  let release!: (value: Availability<CatalogItem>) => void
  const result = new Promise<Availability<CatalogItem>>(resolve => { release = resolve })
  const type = vi.fn(() => result)
  const client: CatalogClient = {
    type, search: async () => ({ items: [], source: 'engine' }),
    rack: async () => ({ status: 'unavailable', reason: 'synthetic' }),
    charges: async () => ({ status: 'unavailable', reason: 'synthetic' }),
    requirements: async () => ({ status: 'unavailable', reason: 'synthetic' }),
  }
  store.catalogClient = client
  const adding = store.requestEquipmentEdit({ typeId: 99, gesture: 'keyboard', target: { bay: 'cargo' } })
  return { type, adding, release: () => release({ status: 'available', value: { typeId: 99, name: 'Synthetic', englishName: 'Synthetic', groupId: 0, path: [] } }) }
}

beforeEach(() => { vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} }) })
afterEach(() => {
  vi.unstubAllGlobals(); vi.restoreAllMocks()
  Object.defineProperty(personalLibrary, 'bridge', { value: undefined, configurable: true })
})

describe('cargo row identity, not item type identity', () => {
  it.each([0, 1])('edits only duplicate row %i and preserves ordered quantities through undo/redo and save/reopen', async index => {
    const { store, save, source } = personalCargo()
    const expected = originalCargo(); expected[index]!.count = 9
    store.editInventory('cargo', { index }, 9)
    expect(store.fitting.cargo).toEqual(expected)
    expect(store.input.cargo).toEqual(requestCargo(expected))
    expect(store.past).toHaveLength(1)
    expect(store.personalStatus).toEqual({ key: 'personal.unsaved', params: {} })
    store.undo()
    expect(store.fitting.cargo).toEqual(originalCargo())
    expect(store.future).toHaveLength(1)
    store.redo()
    expect(store.fitting.cargo).toEqual(expected)
    expect(await store.savePersonal()).toBe(true)
    expect(save).toHaveBeenCalledTimes(1)
    const saved = save.mock.calls[0]![0]
    expect(saved.request).toEqual({ ...source.request, cargo: requestCargo(expected) })
    const reopened = new WorkbenchStore(); reopened.openPersonal(saved)
    expect(reopened.input.cargo).toEqual(requestCargo(expected))
    expect(source.request.cargo).toEqual(requestCargo(originalCargo()))
  })

  it.each([0, 1])('deletes only duplicate row %i and preserves its neighbor through undo/redo and save/reopen', async index => {
    const { store, save, source } = personalCargo()
    const expected = originalCargo().filter((_row, position) => position !== index)
    store.editInventory('cargo', { index }, 0)
    expect(store.fitting.cargo).toEqual(expected)
    expect(store.input.cargo).toEqual(requestCargo(expected))
    expect(store.past).toHaveLength(1)
    store.undo()
    expect(store.fitting.cargo).toEqual(originalCargo())
    store.redo()
    expect(store.fitting.cargo).toEqual(expected)
    expect(await store.savePersonal()).toBe(true)
    const saved = save.mock.calls[0]![0]
    expect(saved.request).toEqual({ ...source.request, cargo: requestCargo(expected) })
    const reopened = new WorkbenchStore(); reopened.openPersonal(saved)
    expect(reopened.input.cargo).toEqual(requestCargo(expected))
    expect(source.request.cargo).toEqual(requestCargo(originalCargo()))
  })

  it.each([-1, 0.5, NaN, 2])('ignores invalid or missing row position %s without an undo step', index => {
    const { store } = personalCargo(), before = store.snapshot()
    store.editInventory('cargo', { index }, 9)
    store.editInventory('cargo', { index }, 0)
    expect(store.snapshot()).toEqual(before)
    expect(store.past).toHaveLength(0)
  })

  it('retains the existing quantity bounds without modifying either duplicate', () => {
    const { store } = personalCargo(), before = store.snapshot()
    for (const count of [-1, 0.5, NaN, 100001]) store.editInventory('cargo', { index: 1 }, count)
    expect(store.snapshot()).toEqual(before)
    expect(store.past).toHaveLength(0)
  })

  it.each([9, 0])('keeps a queued edit/delete attached to the second row after the first is removed: %i', async count => {
    const { store, save } = personalCargo(), pending = delayedAdd(store)
    await vi.waitFor(() => expect(pending.type).toHaveBeenCalledWith(99))
    store.editInventory('cargo', { index: 0 }, 0)
    const selected = { index: 1 }
    store.editInventory('cargo', selected, count)
    selected.index = 0 // The store owns a copy of the request-time target.
    pending.release(); await pending.adding
    expect(await store.savePersonal()).toBe(true) // Wait for the whole original edit queue.
    const added = { typeId: 99, count: 1 }
    const expected = count === 0 ? [added] : [{ typeId: 42, count }, added]
    expect(store.fitting.cargo).toEqual(expected)
    expect(save.mock.calls[0]![0].request.cargo).toEqual(requestCargo(expected))
    expect(store.past).toHaveLength(3)
    store.undo()
    expect(store.fitting.cargo).toEqual([{ typeId: 42, count: 7 }, added])
    store.undo()
    expect(store.fitting.cargo).toEqual([...originalCargo(), added])
    store.undo()
    expect(store.fitting.cargo).toEqual(originalCargo())
    store.redo(); store.redo(); store.redo()
    expect(store.fitting.cargo).toEqual(expected)
  })

  it('does not redirect a queued request for a deleted row to its same-type neighbor', async () => {
    const { store } = personalCargo(), pending = delayedAdd(store)
    await vi.waitFor(() => expect(pending.type).toHaveBeenCalledWith(99))
    store.editInventory('cargo', { index: 0 }, 0)
    store.editInventory('cargo', { index: 0 }, 9)
    pending.release(); await pending.adding; await store.savePersonal()
    expect(store.fitting.cargo).toEqual([{ typeId: 42, count: 7 }, { typeId: 99, count: 1 }])
    expect(store.past).toHaveLength(2)
  })

  it('cancels pending row requests with the existing edit queue without replaying a late response', async () => {
    const { store } = personalCargo(), pending = delayedAdd(store)
    await vi.waitFor(() => expect(pending.type).toHaveBeenCalledWith(99))
    store.editInventory('cargo', { index: 0 }, 0)
    store.editInventory('cargo', { index: 1 }, 9)
    store.cancelPending(); await pending.adding
    store.editInventory('cargo', { index: 1 }, 8)
    pending.release(); await Promise.resolve(); await Promise.resolve()
    expect(store.fitting.cargo).toEqual([{ typeId: 42, count: 2 }, { typeId: 42, count: 8 }])
    expect(store.past).toHaveLength(1)
  })

  it('Cancel keeps queued duplicate-row edits alive and Save drains them before quit consent', async () => {
    const { store, save } = personalCargo(), pending = delayedAdd(store)
    await vi.waitFor(() => expect(pending.type).toHaveBeenCalledWith(99))
    store.editInventory('cargo', { index: 0 }, 0)
    store.editInventory('cargo', { index: 1 }, 9)
    const before = store.snapshot(), closing = store.requestQuit()
    expect(store.transition?.kind).toBe('quit')
    await store.resolveTransition('cancel')
    expect(await closing).toBe(false)
    expect(store.snapshot()).toEqual(before)
    expect(store.dirty).toBe(true)
    expect(save).not.toHaveBeenCalled()

    const quitting = store.requestQuit(), saving = store.resolveTransition('save')
    expect(save).not.toHaveBeenCalled()
    pending.release(); await pending.adding; await saving
    expect(await quitting).toBe(true)
    const expected = [{ typeId: 42, count: 9 }, { typeId: 99, count: 1 }]
    expect(store.fitting.cargo).toEqual(expected)
    expect(save).toHaveBeenCalledTimes(1)
    expect(save.mock.calls[0]![0].request.cargo).toEqual(requestCargo(expected))
    expect(store.dirty).toBe(false)
    expect(store.quitApproved).toBe(true)
  })

  it('Discard cancels queued duplicate-row edits before replacing the draft and never replays late targets', async () => {
    const { store, save, source } = personalCargo(), pending = delayedAdd(store)
    await vi.waitFor(() => expect(pending.type).toHaveBeenCalledWith(99))
    store.editInventory('cargo', { index: 0 }, 0)
    store.editInventory('cargo', { index: 1 }, 9)
    const replacement = { ...source, id: 'personal-22345678-1234-1234-1234-123456789abc' }
    const opening = store.openPersonal(replacement)
    expect(store.transition?.kind).toBe('personal')
    const discarding = store.resolveTransition('discard')
    // Replacement is synchronous: stale pending-count bookkeeping must not mark
    // the newly opened, unchanged draft dirty even before cancellation settles.
    expect(store.fit.id).toBe(replacement.id)
    expect(store.dirty).toBe(false)
    expect(save).not.toHaveBeenCalled()
    await discarding; expect(await opening).toBe(true)

    store.editInventory('cargo', { index: 1 }, 8)
    pending.release(); await pending.adding
    const expected = [{ typeId: 42, count: 2 }, { typeId: 42, count: 8 }]
    expect(store.fitting.cargo).toEqual(expected)
    expect(store.past).toHaveLength(1)
    expect(store.dirty).toBe(true)
    expect(await store.savePersonal()).toBe(true)
    expect(save).toHaveBeenCalledTimes(1)
    expect(save.mock.calls[0]![0].request.cargo).toEqual(requestCargo(expected))
    expect(store.dirty).toBe(false)
  })

  it('keeps the drone typeId path and active-count clamping independent of cargo rows', () => {
    const { store } = personalCargo()
    store.fitting.drones = [{ typeId: 42, index: 0, count: 3, active: 2 }]
    store.editInventory('drone', 42, 1)
    expect(store.input.drones).toEqual([{ typeId: 42, index: 0, count: 1, active: 1 }])
    expect(store.fitting.cargo).toEqual(originalCargo())
    store.undo()
    expect(store.input.drones).toEqual([{ typeId: 42, index: 0, count: 3, active: 2 }])
    expect(store.fitting.cargo).toEqual(originalCargo())
  })
})

describe('drone stack ownership in the ordered editor', () => {
  it.each(['quantity', 'decrease', 'recall', 'remove', 'split'])('targets just the second stack: %s', async action => {
    const { store, source, save } = personalCargo(droneRows())
    const expected = droneRows()
    if (action === 'remove') {
      store.editInventory('drone', { index: 1 }, 0)
      expected.pop()
    } else if (action === 'quantity') {
      store.editInventory('drone', { index: 1 }, 2)
      Object.assign(expected[1]!, { count: 2, active: 2 })
    } else if (action === 'split') {
      store.editInventory('drone', { index: 1 }, 7)
      expected[1]!.count = 5
      expected.push({ typeId: 42, index: 2, count: 2, active: 0 })
    } else {
      expected[1]!.active = action === 'recall' ? 0 : 1
      store.setDroneActive(1, expected[1]!.active)
    }
    expect(store.input.drones).toEqual(expected)
    expect(store.past).toHaveLength(1)
    expect(save).not.toHaveBeenCalled()
    store.undo()
    expect(store.input.drones).toEqual(droneRows())
    store.redo()
    expect(await store.savePersonal()).toBe(true)
    const saved = save.mock.calls[0]![0]
    expect(saved.request).toEqual({ ...source.request, drones: expected })
    const reopened = new WorkbenchStore()
    await reopened.openPersonal(saved)
    expect(reopened.input).toEqual(store.input)
    expect(source.request.drones).toEqual(droneRows())
  })

  it('ignores ambiguity, missing rows, malformed values and no-ops without history', () => {
    const { store } = personalCargo(droneRows())
    store.editInventory('drone', 42, 0)
    store.editInventory('drone', { index: 2 }, 1)
    store.editInventory('drone', { index: 1 }, 4)
    for (const n of [NaN, -1, 1.5, 100001]) {
      store.editInventory('drone', { index: 1 }, n)
      store.setDroneActive(1, n)
    }
    store.setDroneActive(1, 5)
    expect(store.input.drones).toEqual(droneRows())
    expect(store.past).toHaveLength(0)
    expect(store.dirty).toBe(false)
  })

  it.each([0, 6])('reconciles a pending resize and recall after the first count becomes %i', async count => {
    const { store } = personalCargo(droneRows()), pending = delayedAdd(store)
    await vi.waitFor(() => expect(pending.type).toHaveBeenCalled())
    store.editInventory('drone', { index: 0 }, count)
    if (!count) store.setDroneActive(0, 0) // The first row has already been removed at execution.
    const target = { index: 1 }
    store.editInventory('drone', target, 2)
    target.index = 0
    store.setDroneActive(1, 1)
    pending.release(); await pending.adding
    expect(await store.savePersonal()).toBe(true)
    expect(store.input.drones).toEqual([
      ...(count ? [{ index: 0, typeId: 42, count: 5, active: 1 }, { index: 1, typeId: 42, count: 1, active: 0 }] : []),
      { index: count ? 2 : 0, typeId: 42, count: 2, active: 1 },
    ])
    expect(store.past).toHaveLength(4)
  })

  it('discards queued drone intent when the draft is replaced, even if both rows look identical', async () => {
    const { store, source, save } = personalCargo(droneRows()), pending = delayedAdd(store)
    await vi.waitFor(() => expect(pending.type).toHaveBeenCalled())
    store.editInventory('drone', { index: 0 }, 0)
    store.setDroneActive(1, 0)
    const opening = store.openPersonal({ ...source, id: 'personal-22345678-1234-1234-1234-123456789abc' })
    await store.resolveTransition('discard')
    expect(await opening).toBe(true)
    pending.release(); await pending.adding
    expect(store.input.drones).toEqual(droneRows())
    expect(store.past).toHaveLength(0)
    expect(save).not.toHaveBeenCalled()
  })

  it('preserves every row and history when catalog admission fails before commit', async () => {
    const { store, save } = personalCargo(droneRows())
    let fail!: () => void
    const result = new Promise<Availability<CatalogItem>>(resolve => {
      fail = () => resolve({ status: 'unavailable', reason: 'synthetic' })
    })
    const type = vi.fn(() => result)
    store.catalogClient = { ...store.catalogClient, type }
    const before = store.snapshot()
    const adding = store.requestEquipmentEdit({ typeId: 42, gesture: 'keyboard', target: { bay: 'drone' } })
    await vi.waitFor(() => expect(type).toHaveBeenCalled())
    fail(); await adding
    expect(store.snapshot()).toEqual(before)
    expect(store.past).toHaveLength(0)
    expect(store.dirty).toBe(false)
    expect(save).not.toHaveBeenCalled()
  })

  it('does not apply a pending stack edit after replacing the catalog client', async () => {
    const { store } = personalCargo(droneRows()), pending = delayedAdd(store)
    await vi.waitFor(() => expect(pending.type).toHaveBeenCalled())
    store.editInventory('drone', { index: 1 }, 0)
    store.catalogClient = { ...store.catalogClient }
    await pending.adding; pending.release(); await Promise.resolve()
    expect(store.input.drones).toEqual(droneRows())
    expect(store.past).toHaveLength(0)
    expect(store.dirty).toBe(false)
  })
})
