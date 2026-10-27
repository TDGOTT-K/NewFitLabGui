import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WorkbenchStore } from './store.svelte'
import { personalLibrary, type PersonalFit } from '../library/personal.svelte'
import { exampleFits } from '../library/model'
import { metadata } from './drafts'

const record = (suffix = 'abc'): PersonalFit => ({ id: `personal-12345678-1234-1234-1234-123456789${suffix}`,
  name: `Synthetic ${suffix}`, notes: '', tags: [], characterName: '', request: { schemaVersion: 'fit-eval-v1',
    hullTypeId: 587, modules: [], drones: [], cargo: null, implants: [], boosters: [], skills: { defaultLevel: 0, levels: {} } } })
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  Object.defineProperty(personalLibrary, 'bridge', { configurable: true, value: {} })
  personalLibrary.fits = [record(), record('abd')]; personalLibrary.error = null
  vi.spyOn(personalLibrary, 'select').mockResolvedValue(true)
  vi.spyOn(personalLibrary, 'save').mockResolvedValue(true)
  vi.spyOn(personalLibrary, 'delete').mockImplementation(async id => {
    personalLibrary.fits = personalLibrary.fits.filter(fit => fit.id !== id)
    return true
  })
})
afterEach(() => {
  vi.restoreAllMocks(); vi.unstubAllGlobals()
  Object.defineProperty(personalLibrary, 'bridge', { configurable: true, value: undefined })
  personalLibrary.fits = []; personalLibrary.selectedId = null; personalLibrary.error = null
})
async function opened() {
  const store = new WorkbenchStore()
  await store.openPersonal(record())
  store.edit({ ...metadata(store.fit), notes: 'Independent unsaved fitting' }, { key: 'workbenchTitle.notesChanged', params: {} })
  vi.mocked(personalLibrary.select).mockClear()
  return store
}
const state = (store: WorkbenchStore) => JSON.stringify({ snapshot: store.snapshot(), past: store.past,
  future: store.future, revision: store.revision, dirty: store.dirty, message: store.message, status: store.personalStatus })

describe('Library named deletion (synthetic persistence)', () => {
  it('tombstones the matching editor only after success, without replacing it with a sample or saving it', async () => {
    const store = await opened(), before = store.snapshot(), past = JSON.stringify(store.past)
    expect(await store.deletePersonal(record().id)).toBe(true)
    expect(store.fit.id).toBe(record().id) // Original red: replaced with exampleFits[0].
    expect(store.snapshot()).toEqual(before); expect(JSON.stringify(store.past)).toBe(past)
    expect(store.editorDeleted).toBe(true); expect(store.dirty).toBe(false)
    expect(personalLibrary.save).not.toHaveBeenCalled(); expect(personalLibrary.select).not.toHaveBeenCalled()
  })

  it('deletes another row without changing current draft, dirty state, history or selected identity', async () => {
    const store = await opened(), before = state(store)
    personalLibrary.selectedId = record().id
    expect(await store.deletePersonal(record('abd').id)).toBe(true)
    expect(state(store)).toBe(before); expect(personalLibrary.selectedId).toBe(record().id)
    expect(personalLibrary.save).not.toHaveBeenCalled(); expect(personalLibrary.select).not.toHaveBeenCalled()
    expect(await store.savePersonal()).toBe(true) // Only the subsequent explicit Save persists this draft.
    expect(personalLibrary.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: record().id,
      notes: 'Independent unsaved fitting' }))
  })

  it('keeps a failed delete retryable with the complete dirty draft and history intact', async () => {
    const store = await opened(), before = state(store)
    vi.mocked(personalLibrary.delete).mockResolvedValue(false)
    expect(await store.deletePersonal(record().id)).toBe(false)
    expect(state(store)).toBe(before); expect(store.editorDeleted).toBe(false); expect(store.deletingId).toBeNull()
    vi.mocked(personalLibrary.delete).mockResolvedValue(true)
    expect(await store.deletePersonal(record().id)).toBe(true)
  })

  it('removes a never-saved working row locally without issuing a nonexistent backend delete or save', async () => {
    const store = new WorkbenchStore()
    await store.newPersonal(587, 'Never saved')
    expect(await store.deletePersonal(store.fit.id)).toBe(true)
    expect(store.editorDeleted).toBe(true); expect(store.dirty).toBe(false)
    expect(personalLibrary.delete).not.toHaveBeenCalled(); expect(personalLibrary.save).not.toHaveBeenCalled()
  })

  it('rejects duplicate deletes, overlapping save/rename and missing or read-only targets without queuing consent', async () => {
    const store = await opened(), write = deferred<boolean>()
    store.saving = true
    expect(await store.deletePersonal(record().id)).toBe(false)
    expect(store.transition).toBeNull(); expect(personalLibrary.delete).not.toHaveBeenCalled()
    store.saving = false
    for (const id of [exampleFits[0]!.id, 'personal-missing']) expect(await store.deletePersonal(id)).toBe(false)
    vi.mocked(personalLibrary.delete).mockReturnValue(write.promise)
    const pending = store.deletePersonal(record().id)
    expect(store.deletingId).toBe(record().id)
    expect(await store.deletePersonal(record().id)).toBe(false)
    expect(await store.savePersonal()).toBe(false)
    expect(await store.renamePersonal(record('abd').id, 'Overlapping')).toBe(false)
    expect(personalLibrary.delete).toHaveBeenCalledTimes(1)
    write.resolve(true); expect(await pending).toBe(true); expect(store.deletingId).toBeNull()
  })

  it.each(['same', 'other'] as const)('does not tombstone a replacement %s-id draft when an old delete receipt arrives', async replacement => {
    const store = await opened(), write = deferred<boolean>()
    vi.mocked(personalLibrary.delete).mockReturnValue(write.promise)
    const pending = store.deletePersonal(record().id)
    const changing = store.openPersonal({ ...record(replacement === 'same' ? 'abc' : 'abd'), name: 'New editor lifetime' })
    await store.resolveTransition('discard'); expect(await changing).toBe(true)
    const before = state(store)
    write.resolve(true); expect(await pending).toBe(true)
    expect(state(store)).toBe(before); expect(store.editorDeleted).toBe(false)
  })

  it('retires pending edits of the deleted editor and never lets their late response recreate a working row', async () => {
    const store = await opened(), lookup = deferred<void>()
    store.catalogClient = { ...store.catalogClient, type: async typeId => {
      await lookup.promise
      return { status: 'available', value: { typeId, name: 'Synthetic cargo', englishName: 'Synthetic cargo', groupId: 0, path: [] } }
    } }
    const editing = store.requestEquipmentEdit({ typeId: 34, gesture: 'keyboard', target: { bay: 'cargo' } })
    expect(await store.deletePersonal(record().id)).toBe(true)
    const before = store.snapshot()
    lookup.resolve(); await editing
    expect(store.snapshot()).toEqual(before); expect(store.editorDeleted).toBe(true); expect(store.dirty).toBe(false)
  })

  it('does not resurrect deleted content through Save, quit consent or reopening its stale row; a new fit is explicit', async () => {
    const store = await opened()
    await store.deletePersonal(record().id)
    expect(await store.savePersonal()).toBe(false)
    expect(await store.savePersonal(true)).toBe(false)
    expect(await store.open({ id: record().id, shipId: 587, characterName: '', ...metadata(record()) })).toBe(false)
    expect(await store.requestQuit()).toBe(true); expect(store.transition).toBeNull()
    expect(personalLibrary.save).not.toHaveBeenCalled()
    await store.newPersonal(587, 'Explicit new fit')
    expect(store.editorDeleted).toBe(false); expect(store.dirty).toBe(true)
    expect(await store.savePersonal()).toBe(true)
  })

  it('starts an explicit import with no undo path back into the deleted editor', async () => {
    const store = await opened()
    await store.deletePersonal(record().id)
    const { decodeFitCodes } = await import('../share/codec')
    const { default: codes } = await import('../share/fixtures.json')
    expect(await store.importShare(await decodeFitCodes(codes.evf4))).toBe(true)
    const before = store.snapshot()
    expect(store.editorDeleted).toBe(false); expect(store.past).toEqual([])
    store.undo(); expect(store.snapshot()).toEqual(before)
    expect(personalLibrary.save).not.toHaveBeenCalled()
  })
})
