import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { WorkbenchStore } from './store.svelte'
import { personalLibrary } from '../library/personal.svelte'
import type { PortableFit } from '../share/types'
import { metadata } from './drafts'

const portable = (): PortableFit => ({ format: 'EVF2', hullTypeId: 588, name: 'Synthetic import', notes: '', tags: ['Local'],
  pilot: '', slots: [], drones: [], cargo: [], levels: {} })
beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  Object.defineProperty(personalLibrary, 'bridge', { configurable: true, value: {} })
  vi.spyOn(personalLibrary, 'save').mockResolvedValue(true)
  vi.spyOn(personalLibrary, 'select').mockResolvedValue(true)
  personalLibrary.error = null
})
afterEach(() => {
  vi.restoreAllMocks(); vi.unstubAllGlobals()
  Object.defineProperty(personalLibrary, 'bridge', { configurable: true, value: undefined })
  personalLibrary.error = null
})
async function dirty() {
  const store = new WorkbenchStore()
  await store.newPersonal(587, 'Synthetic old')
  store.edit({ ...metadata(store.fit), notes: 'Unsaved original' }, { key: 'workbenchTitle.notesChanged', params: {} })
  return store
}
const state = (store: WorkbenchStore) => JSON.stringify({ snapshot: store.snapshot(), past: store.past, future: store.future, dirty: store.dirty })

it('already-aborted share imports and cancellation while awaiting consent are nonmutating and do no I/O', async () => {
  const store = await dirty(), before = state(store), cancelled = new AbortController()
  const evaluate = vi.spyOn(store.engineClient, 'evaluateFit')
  cancelled.abort()
  expect(await store.importShare(portable(), { signal: cancelled.signal })).toBe(false)
  const controller = new AbortController(), pending = store.importShare(portable(), { signal: controller.signal })
  expect(store.transition?.kind).toBe('import')
  controller.abort()
  expect(await pending).toBe(false); expect(store.transition).toBeNull()
  await store.resolveTransition('discard')
  expect(state(store)).toBe(before)
  expect(personalLibrary.save).not.toHaveBeenCalled(); expect(personalLibrary.select).not.toHaveBeenCalled()
  expect(localStorage.setItem).not.toHaveBeenCalled(); expect(evaluate).not.toHaveBeenCalled()
})

it('aborting a rejected second importer never cancels an unrelated pending intent', async () => {
  const store = await dirty(), quitting = store.requestQuit(), controller = new AbortController()
  expect(await store.importShare(portable(), { signal: controller.signal })).toBe(false)
  controller.abort(); expect(store.transition?.kind).toBe('quit')
  await store.resolveTransition('cancel'); expect(await quitting).toBe(false)
})

for (const success of [true, false]) it(`cancelled import during old-fit Save ignores its late ${success ? 'success' : 'failure'} receipt`, async () => {
  const store = await dirty(), controller = new AbortController()
  let receipt!: (ok: boolean) => void
  vi.mocked(personalLibrary.save).mockReturnValue(new Promise<boolean>(resolve => { receipt = resolve }))
  const importing = store.importShare(portable(), { signal: controller.signal })
  const saving = store.resolveTransition('save')
  await vi.waitFor(() => expect(personalLibrary.save).toHaveBeenCalledOnce())
  controller.abort()
  expect(await importing).toBe(false); expect(store.transition).toBeNull()
  // The issued write is still busy: do not accept a new intent that its finally
  // could accidentally release or whose feedback could receive the old error.
  expect(await store.importShare(portable())).toBe(false)
  receipt(success); await saving
  expect(store.fit.name).toBe('Synthetic old'); expect(store.fitting.share).toBeUndefined()
  expect(store.transition).toBeNull(); expect(store.transitionError).toBeNull(); expect(store.transitionBusy).toBe(false)
  expect(personalLibrary.save).toHaveBeenCalledTimes(1)
})

it('Save failure keeps the import consent recoverable and cancellation preserves the original draft', async () => {
  const store = await dirty(), before = state(store)
  vi.mocked(personalLibrary.save).mockResolvedValue(false)
  const importing = store.importShare(portable())
  await store.resolveTransition('save')
  expect(store.transition?.kind).toBe('import'); expect(store.transitionError?.key).toBe('draftGuard.saveFailed')
  await store.resolveTransition('cancel')
  expect(await importing).toBe(false); expect(state(store)).toBe(before)
})

it('retrying a failed old-draft Save accepts the import only after its own successful receipt', async () => {
  const store = await dirty()
  vi.mocked(personalLibrary.save).mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  const importing = store.importShare(portable())
  await store.resolveTransition('save')
  expect(store.fit.name).toBe('Synthetic old')
  expect(store.transition?.kind).toBe('import')
  expect(store.transitionError?.key).toBe('draftGuard.saveFailed')
  await store.resolveTransition('save')
  expect(await importing).toBe(true)
  expect(store.fit.name).toBe('Synthetic import'); expect(store.dirty).toBe(true)
  expect(store.transition).toBeNull(); expect(store.transitionError).toBeNull()
  expect(personalLibrary.save).toHaveBeenCalledTimes(2)
  for (const [saved] of vi.mocked(personalLibrary.save).mock.calls) {
    expect(saved).toMatchObject({ name: 'Synthetic old', notes: 'Unsaved original' })
    expect(saved.share).toBeUndefined()
  }
})

it('abort after the consent commit cannot report an accepted import as cancelled', async () => {
  const store = await dirty(), controller = new AbortController()
  const importing = store.importShare(portable(), { signal: controller.signal })
  const accepting = store.resolveTransition('discard')
  // Replacement is synchronous; the consent acknowledgement resumes in a
  // microtask. Closing in that gap retires the dialog, not the accepted draft.
  expect(store.fitting.share?.name).toBe('Synthetic import')
  const accepted = state(store)
  controller.abort()
  expect(await importing).toBe(true)
  await accepting
  expect(state(store)).toBe(accepted)
  expect(store.transition).toBeNull(); expect(store.transitionBusy).toBe(false)
  expect(personalLibrary.save).not.toHaveBeenCalled()
})

it('explicit discard commits a captured portable draft once, supports undo/redo, and persists only on explicit Save', async () => {
  const store = await dirty(), before = store.snapshot(), fit = portable(), controller = new AbortController()
  const importing = store.importShare(fit, { signal: controller.signal })
  fit.name = 'Later source edit'; fit.tags.push('Later')
  await store.resolveTransition('discard'); expect(await importing).toBe(true)
  const accepted = store.snapshot()
  expect(store.fit).toMatchObject({ name: 'Synthetic import', tags: ['Local'] })
  expect(store.dirty).toBe(true); expect(personalLibrary.save).not.toHaveBeenCalled()
  // Once accepted, closing the dialog does not roll back the draft.
  controller.abort(); expect(store.snapshot()).toEqual(accepted)
  store.undo(); expect(store.snapshot()).toEqual(before)
  store.redo(); expect(store.snapshot()).toEqual(accepted)
  expect(await store.savePersonal()).toBe(true)
  expect(personalLibrary.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ share: expect.objectContaining({ name: 'Synthetic import' }) }))
})
