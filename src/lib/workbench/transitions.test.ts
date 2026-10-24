import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WorkbenchStore } from './store.svelte'
import { metadata } from './drafts'
import { personalLibrary, type PersonalFit } from '../library/personal.svelte'
import type { Availability, CatalogItem } from '../catalog/types'
import fixture from '../../../reference/fixture.json'
import { sameDraftValue } from './draft-values'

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
  store.edit({ ...metadata(store.fit), name: 'Unsaved <b>{name} $&</b>' }, { key: 'workbenchTitle.nameChanged', params: {} })
  store.editInventory('cargo', { index: 0 }, 2) // No existing row: no invented inventory.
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
    store.catalogClient = { search: async () => ({ source: 'engine', items: [] }),
      type: async () => ({ status: 'available', value: { typeId: 34, name: 'Synthetic', englishName: 'Synthetic', groupId: 0, path: [] } }),
      rack: async () => ({ status: 'unavailable', reason: 'synthetic' }), charges: async () => ({ status: 'available', value: [] }),
      requirements: async () => ({ status: 'available', value: [] }) }
    await store.requestEquipmentEdit({ typeId: 34, gesture: 'keyboard', target: { bay: 'cargo' } })
    const before = store.snapshot(), past = JSON.parse(JSON.stringify(store.past))
    const opening = store.openPersonal(saved('A'))
    expect(store.transition).not.toBeNull()
    expect(store.snapshot()).toEqual(before)
    expect(store.past).toEqual(past)
    expect(personalLibrary.select).toHaveBeenCalledTimes(1)
    await store.resolveTransition('cancel')
    expect(await opening).toBe(false)
    expect(store.snapshot()).toEqual(before); expect(store.dirty).toBe(true)
    expect(store.input.cargo).toEqual([{ typeId: 34, quantity: 1 }])
  })

  for (const intent of intents) {
    it(`${intent}: cancel is nonmutating, discard is explicit, and save precedes the intended transition`, async () => {
      for (const choice of ['cancel', 'discard', 'save'] as const) {
        const store = await edited(), before = store.snapshot(), past = JSON.parse(JSON.stringify(store.past))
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
        else if (choice !== 'cancel') expect(store.fit.name).toBe(intent === 'new' ? 'New synthetic'
          : intent === 'same' && choice === 'save' ? before.metadata.name : saved(intent === 'switch' ? 'B' : 'A').name)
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
    const intent = store.transition
    const saving = store.resolveTransition('save')
    store.edit({ ...metadata(store.fit), notes: 'After write started' }, { key: 'workbenchTitle.notesChanged', params: {} })
    const before = store.snapshot(), past = JSON.parse(JSON.stringify(store.past)), future = JSON.parse(JSON.stringify(store.future))
    expect(await store.newPersonal(588)).toBe(false)
    write.resolve(true); await saving
    expect(store.fit.name).toContain('Unsaved'); expect(store.fit.notes).toBe('After write started')
    expect(store.dirty).toBe(true); expect(store.transition).not.toBeNull()
    expect(store.transitionError).toEqual({ key: 'draftGuard.changedDuringSave', params: {} })
    expect(store.snapshot()).toEqual(before); expect(store.past).toEqual(past); expect(store.future).toEqual(future)
    expect(store.transition).toBe(intent); expect(store.transitionBusy).toBe(false)
    vi.mocked(personalLibrary.save).mockResolvedValue(false)
    expect(personalLibrary.error).toBeNull()
    await store.resolveTransition('save')
    expect(store.transition).not.toBeNull(); expect(store.fit.notes).toBe('After write started')
    expect(store.transitionError).toEqual({ key: 'draftGuard.saveFailed', params: {} })
    expect(store.snapshot()).toEqual(before); expect(store.past).toEqual(past); expect(store.future).toEqual(future)
    expect(store.transition).toBe(intent); expect(store.transitionBusy).toBe(false)
    await store.resolveTransition('cancel'); expect(await opening).toBe(false)
  })

  for (const replacement of ['same', 'new', 'switch', 'return-via-new', 'return-via-switch'] as const) {
    it(`does not attach an old same-id save acknowledgement to a replacement draft: ${replacement}`, async () => {
      const store = await edited(), write = deferred<boolean>()
      vi.mocked(personalLibrary.save).mockReturnValue(write.promise)
      const saving = store.savePersonal()
      expect(personalLibrary.save).toHaveBeenCalledWith(expect.objectContaining({ name: store.fit.name }))
      const changing = replacement === 'same' ? store.openPersonal(saved('A'))
        : replacement === 'new' || replacement === 'return-via-new' ? store.newPersonal(588, 'Replacement new')
          : store.openPersonal(saved('B'))
      expect(store.transition).not.toBeNull()
      await store.resolveTransition('discard'); expect(await changing).toBe(true)
      if (replacement.startsWith('return-via-')) {
        const returning = store.openPersonal(saved('A'))
        await store.resolveTransition('discard'); expect(await returning).toBe(true)
      }
      const replacementState = JSON.stringify({ snapshot: store.snapshot(), past: store.past, future: store.future,
        status: store.personalStatus, message: store.message, dirty: store.dirty, revision: store.revision })
      write.resolve(true)
      expect(await saving).toBe(true) // Disk acknowledged the old write, not this replacement draft.
      expect(JSON.stringify({ snapshot: store.snapshot(), past: store.past, future: store.future,
        status: store.personalStatus, message: store.message, dirty: store.dirty, revision: store.revision })).toBe(replacementState)
      if (store.fit.id === saved('A').id) {
        // The old save must not replace this generation's opened baseline either.
        store.edit({ ...metadata(store.fit), notes: 'Replacement edit' }, { key: 'workbenchTitle.notesChanged', params: {} })
        expect(store.dirty).toBe(true)
        store.undo(); expect(store.dirty).toBe(false)
      }
    })
  }

  it('does not reidentify a reopened sample when its old personal-copy save acknowledges', async () => {
    const store = new WorkbenchStore(), write = deferred<boolean>(), sourceId = store.fit.id
    store.edit({ ...metadata(store.fit), name: 'Old sample copy write' }, { key: 'workbenchTitle.nameChanged', params: {} })
    vi.mocked(personalLibrary.save).mockReturnValue(write.promise)
    const saving = store.savePersonal(), changing = store.openPersonal(saved('B'))
    await store.resolveTransition('discard'); expect(await changing).toBe(true)
    const { exampleFits } = await import('../library/model')
    const source = exampleFits.find(fit => fit.id === sourceId)!
    const returning = store.open(source)
    await store.resolveTransition('discard'); expect(await returning).toBe(true)
    const before = store.snapshot(), status = store.personalStatus
    write.resolve(true); expect(await saving).toBe(true)
    expect(store.snapshot()).toEqual(before); expect(store.fit.id).toBe(sourceId)
    expect(store.personalStatus).toEqual(status); expect(store.past).toEqual([])
  })

  it('Discard/quit invalidates a Save still waiting on discarded queued edits, without starting a new disk write', async () => {
    const store = await edited(), lookup = deferred<Availability<CatalogItem>>()
    store.catalogClient = { search: async () => ({ source: 'engine', items: [] }), type: () => lookup.promise,
      rack: async () => ({ status: 'unavailable', reason: 'synthetic' }), charges: async () => ({ status: 'available', value: [] }),
      requirements: async () => ({ status: 'available', value: [] }) }
    const editing = store.requestEquipmentEdit({ typeId: 34, gesture: 'keyboard', target: { bay: 'cargo' } })
    const saving = store.savePersonal(), closing = store.requestQuit()
    await store.resolveTransition('discard'); expect(await closing).toBe(true)
    expect(await saving).toBe(false); expect(personalLibrary.save).not.toHaveBeenCalled()
    lookup.resolve({ status: 'available', value: { typeId: 34, name: 'Late', englishName: 'Late', groupId: 0, path: [] } })
    await editing; expect(store.input.cargo).toBeNull(); expect(store.quitApproved).toBe(true)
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
    store.edit({ ...metadata(store.fit), name: 'Already editing' }, { key: 'workbenchTitle.nameChanged', params: {} })
    expect(await store.restoreSelected(saved('A'), revision)).toBe(false)
    expect(store.fit.name).toBe('Already editing'); expect(store.transition).toBeNull()
  })

  it('does not apply delayed startup restoration over an already requested lookup', async () => {
    const store = new WorkbenchStore(), revision = store.revision, lookup = deferred<Availability<CatalogItem>>()
    store.catalogClient = { search: async () => ({ source: 'engine', items: [] }), type: () => lookup.promise,
      rack: async () => ({ status: 'unavailable', reason: 'synthetic' }), charges: async () => ({ status: 'available', value: [] }),
      requirements: async () => ({ status: 'available', value: [] }) }
    const editing = store.requestEquipmentEdit({ typeId: 34, gesture: 'keyboard', target: { bay: 'cargo' } })
    expect(await store.restoreSelected(saved('A'), revision)).toBe(false)
    expect(store.transition).toBeNull()
    store.cancelPending(); await editing
  })

  it('Cancel keeps queued work alive; returning to the same in-memory fixture is non-destructive', async () => {
    const store = new WorkbenchStore(), lookup = deferred<Availability<CatalogItem>>()
    store.catalogClient = { search: async () => ({ source: 'engine', items: [] }), type: () => lookup.promise,
      rack: async () => ({ status: 'unavailable', reason: 'synthetic' }), charges: async () => ({ status: 'available', value: [] }),
      requirements: async () => ({ status: 'available', value: [] }) }
    const { exampleFits } = await import('../library/model')
    const editing = store.requestEquipmentEdit({ typeId: 34, gesture: 'keyboard', target: { bay: 'cargo' } })
    expect(await store.open(exampleFits[0]!)).toBe(true)
    expect(store.transition).toBeNull(); expect(store.dirty).toBe(true)
    const switching = store.openPersonal(saved('A'))
    await store.resolveTransition('cancel'); expect(await switching).toBe(false)
    lookup.resolve({ status: 'available', value: { typeId: 34, name: 'Synthetic', englishName: 'Synthetic', groupId: 0, path: [] } })
    await editing
    expect(store.fit.id).toBe(exampleFits[0]!.id)
    expect(store.input.cargo).toEqual([{ typeId: 34, quantity: 1 }])
    expect(personalLibrary.select).not.toHaveBeenCalled()
  })

  it('compares complete values without conflating absent/null, signed zero or opaque portable fields', () => {
    expect(sameDraftValue({ cargo: null }, {})).toBe(false)
    expect(sameDraftValue({ cargo: [] }, { cargo: null })).toBe(false)
    expect(sameDraftValue({ value: -0 }, { value: 0 })).toBe(false)
    expect(sameDraftValue({ share: { pilot: '{name} $&', notes: '<b>保存</b>' } },
      { share: { notes: '<b>保存</b>', pilot: '{name} $&' } })).toBe(true)
    expect(sameDraftValue({ share: { pilot: 'A' } }, { share: { pilot: 'B' } })).toBe(false)
  })

  it('never claims full Save on the browser metadata-only backend and retains same-record fixture drafts', async () => {
    Object.defineProperty(personalLibrary, 'bridge', { configurable: true, value: undefined })
    const store = new WorkbenchStore(), id = store.fit.id
    store.edit({ ...metadata(store.fit), name: 'Retained browser metadata' }, { key: 'workbenchTitle.nameChanged', params: {} })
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
