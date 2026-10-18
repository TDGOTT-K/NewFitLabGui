import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WorkbenchStore } from './store.svelte'
import { metadata } from './drafts'
import { personalLibrary, type PersonalFit } from '../library/personal.svelte'
import type { Availability, CatalogItem } from '../catalog/types'
import fixture from '../../../reference/fixture.json'

const saved = (letter: 'A' | 'B'): PersonalFit => ({
  id: `personal-${letter === 'A' ? '12345678' : '22345678'}-1234-1234-1234-123456789abc`,
  name: `Synthetic ${letter} {name} $&`, notes: '', tags: [], characterName: 'Synthetic pilot',
  request: { schemaVersion: 'fit-eval-v1', hullTypeId: fixture.fits[0]!.shipId, modules: [], drones: [],
    cargo: null, implants: [], boosters: [], skills: { defaultLevel: 0, levels: {} } },
})
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(yes => { resolve = yes })
  return { promise, resolve }
}
beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  Object.defineProperty(personalLibrary, 'bridge', { configurable: true, value: {} })
  vi.spyOn(personalLibrary, 'select').mockResolvedValue(true)
  vi.spyOn(personalLibrary, 'save').mockResolvedValue(true)
  personalLibrary.fits = [saved('A'), saved('B')]
  personalLibrary.error = null
})
afterEach(() => {
  vi.restoreAllMocks(); vi.unstubAllGlobals()
  Object.defineProperty(personalLibrary, 'bridge', { configurable: true, value: undefined })
  personalLibrary.fits = []; personalLibrary.selectedId = null; personalLibrary.error = null
})

async function edited() {
  const store = new WorkbenchStore()
  await store.openPersonal(saved('A'))
  store.edit({ ...metadata(store.fit), name: 'Unsaved <b>{name} $&</b>' }, 'rename')
  store.editInventory('cargo', 34, 2) // No existing entry: no invented inventory.
  return store
}
const intents = ['same', 'switch', 'new', 'quit'] as const
function request(store: WorkbenchStore, kind: typeof intents[number]) {
  return kind === 'same' ? store.openPersonal(saved('A')) : kind === 'switch' ? store.openPersonal(saved('B'))
    : kind === 'new' ? store.newPersonal(587, 'New synthetic') : store.requestQuit()
}

describe('one guarded workbench draft boundary', () => {
  it('does not replace an edited saved fit or erase its history when reopening the SAME record', async () => {
    const store = await edited()
    const before = store.snapshot(), past = structuredClone(store.past)
    const opening = store.openPersonal(saved('A'))
    expect(store.transition).not.toBeNull()
    expect(store.snapshot()).toEqual(before)
    expect(store.past).toEqual(past)
    expect(personalLibrary.select).toHaveBeenCalledTimes(1)
    await store.resolveTransition('cancel')
    expect(await opening).toBe(false)
    expect(store.snapshot()).toEqual(before); expect(store.dirty).toBe(true)
  })

  for (const intent of intents) {
    it(`${intent}: cancel is nonmutating, discard is explicit, and save precedes the intended transition`, async () => {
      for (const choice of ['cancel', 'discard', 'save'] as const) {
        const store = await edited(), before = store.snapshot(), past = structuredClone(store.past)
        const save = vi.mocked(personalLibrary.save); save.mockClear()
        const pending = request(store, intent)
        expect(store.snapshot()).toEqual(before)
        await store.resolveTransition(choice)
        expect(await pending).toBe(choice !== 'cancel')
        if (choice === 'cancel') { expect(store.snapshot()).toEqual(before); expect(store.past).toEqual(past) }
        if (choice === 'save') expect(save).toHaveBeenCalledWith(expect.objectContaining({
          name: before.metadata.name, request: expect.objectContaining({ cargo: null }),
        }))
        else expect(save).not.toHaveBeenCalled()
        if (intent === 'quit') expect(store.quitApproved).toBe(choice !== 'cancel')
        else if (choice !== 'cancel') expect(store.fit.name).toBe(intent === 'new' ? 'New synthetic' : saved(intent === 'switch' ? 'B' : 'A').name)
      }
    })
  }

  it('tracks saved values across edit/undo/redo and new drafts, not status, history length, locale or evaluation', async () => {
    const store = await edited()
    expect(store.dirty).toBe(true)
    store.undo(); expect(store.dirty).toBe(false)
    store.redo(); expect(store.dirty).toBe(true)
    expect(await store.savePersonal()).toBe(true); expect(store.dirty).toBe(false)
    store.undo(); expect(store.dirty).toBe(true)
    store.redo(); expect(store.dirty).toBe(false)
    await store.newPersonal(587); expect(store.dirty).toBe(true)
    expect(await store.savePersonal()).toBe(true); expect(store.dirty).toBe(false)
    await store.savePersonal(true); expect(store.dirty).toBe(false)
  })

  it('blocks a rejected save and a stale successful save without losing later edits or changing the pending intent', async () => {
    const store = await edited(), write = deferred<boolean>()
    vi.mocked(personalLibrary.save).mockReturnValue(write.promise)
    const opening = store.openPersonal(saved('B'))
    const saving = store.resolveTransition('save')
    store.edit({ ...metadata(store.fit), notes: 'After write started' }, 'notes')
    expect(await store.newPersonal(588)).toBe(false)
    write.resolve(true); await saving
    expect(store.fit.name).toContain('Unsaved'); expect(store.fit.notes).toBe('After write started')
    expect(store.dirty).toBe(true); expect(store.transition).not.toBeNull()
    vi.mocked(personalLibrary.save).mockResolvedValue(false)
    await store.resolveTransition('save')
    expect(store.transition).not.toBeNull(); expect(store.fit.notes).toBe('After write started')
    await store.resolveTransition('cancel'); expect(await opening).toBe(false)
  })

  it('saves the latest queued edit before switching and ignores discarded late edits in the next fit', async () => {
    const store = await edited(), lookup = deferred<Availability<CatalogItem>>()
    store.catalogClient = { search: async () => ({ source: 'engine', items: [] }), type: () => lookup.promise,
      rack: async () => ({ status: 'unavailable', reason: 'synthetic' }), charges: async () => ({ status: 'available', value: [] }),
      requirements: async () => ({ status: 'available', value: [] }) }
    const editing = store.requestEquipmentEdit({ typeId: 34, gesture: 'keyboard', target: { bay: 'cargo' } })
    const switching = store.openPersonal(saved('B'))
    const saving = store.resolveTransition('save')
    expect(personalLibrary.save).not.toHaveBeenCalled()
    lookup.resolve({ status: 'available', value: { typeId: 34, name: 'Synthetic', englishName: 'Synthetic', groupId: 0, path: [] } })
    await editing; await saving; expect(await switching).toBe(true)
    expect(personalLibrary.save).toHaveBeenCalledWith(expect.objectContaining({ request: expect.objectContaining({ cargo: [{ typeId: 34, quantity: 1 }] }) }))
    expect(store.input.cargo).toBeNull()

    const late = deferred<Availability<CatalogItem>>()
    store.catalogClient = { ...store.catalogClient, type: () => late.promise }
    const pending = store.requestEquipmentEdit({ typeId: 35, gesture: 'keyboard', target: { bay: 'cargo' } })
    const reopening = store.openPersonal(saved('A'))
    await store.resolveTransition('discard'); expect(await reopening).toBe(true)
    late.resolve({ status: 'available', value: { typeId: 35, name: 'Late', englishName: 'Late', groupId: 0, path: [] } })
    await pending; expect(store.input.cargo).toBeNull(); expect(store.past).toEqual([])
  })

  it('does not apply a delayed startup selection after an intervening draft edit', async () => {
    const store = new WorkbenchStore(), revision = store.revision
    store.edit({ ...metadata(store.fit), name: 'Already editing' }, 'rename')
    expect(await store.restoreSelected(saved('A'), revision)).toBe(false)
    expect(store.fit.name).toBe('Already editing'); expect(store.transition).toBeNull()
  })

  it('never claims full Save on the browser metadata-only backend and retains same-record fixture drafts', async () => {
    Object.defineProperty(personalLibrary, 'bridge', { configurable: true, value: undefined })
    const store = new WorkbenchStore(), id = store.fit.id
    store.edit({ ...metadata(store.fit), name: 'Retained browser metadata' }, 'rename')
    expect(store.canSaveFullDraft).toBe(false)
    const { exampleFits } = await import('../library/model')
    await store.open(exampleFits.find(fit => fit.id === id)!)
    expect(store.fit.name).toBe('Retained browser metadata')
    const quit = store.requestQuit()
    // Metadata has been retained successfully; no unpersisted fitting was introduced.
    expect(await quit).toBe(true)
    store.revokeQuitApproval()
    await store.newPersonal(587)
    const losing = store.requestQuit()
    expect(store.transition).not.toBeNull()
    await store.resolveTransition('save')
    expect(store.transition).not.toBeNull(); expect(personalLibrary.save).not.toHaveBeenCalled()
    await store.resolveTransition('cancel'); expect(await losing).toBe(false)
  })
})
