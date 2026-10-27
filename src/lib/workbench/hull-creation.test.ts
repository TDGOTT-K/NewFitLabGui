import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { WorkbenchStore } from './store.svelte'
import { personalLibrary, type PersonalFit } from '../library/personal.svelte'
import { metadata } from './drafts'

// Isolated synthetic persistence: not native, live Host, or user library evidence.
const fit: PersonalFit = { id: 'personal-12345678-1234-1234-1234-123456789abc', name: 'Synthetic old', notes: '', tags: [], characterName: '',
  request: { schemaVersion: 'fit-eval-v1', hullTypeId: 587, modules: [], drones: [], cargo: null, implants: [], boosters: [], skills: { defaultLevel: 0, levels: {} } } }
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
  await store.openPersonal(fit)
  store.edit({ ...metadata(store.fit), name: 'Unsaved old' }, { key: 'workbenchTitle.nameChanged', params: {} })
  return store
}
const state = (store: WorkbenchStore) => JSON.stringify({ snapshot: store.snapshot(), past: store.past, future: store.future, dirty: store.dirty })

it('hull creation clones form tags into an unsaved empty draft without persistence or evaluation', async () => {
  const store = new WorkbenchStore(), tags = ['Synthetic <tag>', '{opaque}']
  const evaluate = vi.spyOn(store.engineClient, 'evaluateFit')
  expect(await store.newPersonal(588, 'Synthetic new', { tags })).toBe(true)
  tags.push('Later form edit')
  expect(store.fit).toMatchObject({ shipId: 588, name: 'Synthetic new', tags: ['Synthetic <tag>', '{opaque}'] })
  expect(store.input).toMatchObject({ hullTypeId: 588, modules: [], drones: [], implants: [], boosters: [], skills: { defaultLevel: 0, levels: {} } })
  expect(store.dirty).toBe(true); expect(store.past).toEqual([]); expect(store.future).toEqual([])
  expect(personalLibrary.save).not.toHaveBeenCalled(); expect(personalLibrary.select).not.toHaveBeenCalled()
  expect(localStorage.setItem).not.toHaveBeenCalled(); expect(evaluate).not.toHaveBeenCalled()
})

it('hull creation after deletion starts a fresh editable lifetime without resurrecting or saving the deleted draft', async () => {
  const store = await dirty()
  expect(await store.deletePersonal(fit.id)).toBe(true)
  expect(store.editorDeleted).toBe(true)
  expect(await store.newPersonal(588, 'New after deletion', { tags: ['Local'] })).toBe(true)
  expect(store.editorDeleted).toBe(false)
  expect(store.fit.id).not.toBe(fit.id)
  expect(store.fit).toMatchObject({ shipId: 588, name: 'New after deletion', tags: ['Local'] })
  expect(store.dirty).toBe(true)
  expect(store.transition).toBeNull()
  expect(personalLibrary.save).not.toHaveBeenCalled()
})

it('hull creation dirty consent cancel leaves selection, fitting and history unchanged', async () => {
  const store = await dirty(), before = state(store)
  const creating = store.newPersonal(588, 'New', { tags: ['Local'] })
  expect(state(store)).toBe(before)
  await store.resolveTransition('cancel')
  expect(await creating).toBe(false); expect(state(store)).toBe(before)
  expect(personalLibrary.save).not.toHaveBeenCalled()
})

it('hull creation captures immutable name/tags while consent is pending and explicit discard creates only that draft', async () => {
  const store = await dirty(), tags = ['Captured']
  const creating = store.newPersonal(588, 'Captured', { tags })
  tags[0] = 'Later'; tags.push('Later')
  await store.resolveTransition('discard')
  expect(await creating).toBe(true)
  expect(store.fit).toMatchObject({ name: 'Captured', tags: ['Captured'], shipId: 588 })
  expect(personalLibrary.save).not.toHaveBeenCalled()
})

it('hull creation aborted before submission or while awaiting consent cannot later replace the draft', async () => {
  const store = await dirty(), before = state(store), controller = new AbortController()
  controller.abort()
  expect(await store.newPersonal(588, 'Never', { signal: controller.signal })).toBe(false)
  const open = new AbortController(), creating = store.newPersonal(588, 'Cancelled', { signal: open.signal })
  open.abort()
  expect(await creating).toBe(false); expect(store.transition).toBeNull()
  await store.resolveTransition('discard')
  expect(state(store)).toBe(before); expect(personalLibrary.save).not.toHaveBeenCalled()
})

it('hull creation abort after the draft commit still acknowledges accepted creation', async () => {
  const store = await dirty(), controller = new AbortController()
  const creating = store.newPersonal(588, 'Accepted new', { tags: ['Captured'], signal: controller.signal })
  const accepting = store.resolveTransition('discard')
  // The working draft is already replaced; consent acknowledgement awaits a
  // microtask. Retiring the form here cannot report that commit as cancelled.
  expect(store.fit).toMatchObject({ shipId: 588, name: 'Accepted new', tags: ['Captured'] })
  const accepted = state(store)
  controller.abort()
  expect(await creating).toBe(true)
  await accepting
  expect(state(store)).toBe(accepted)
  expect(store.transition).toBeNull(); expect(store.transitionBusy).toBe(false)
  expect(store.dirty).toBe(true); expect(personalLibrary.save).not.toHaveBeenCalled()
})

for (const success of [true, false]) it(`hull creation abort during Save ignores the late ${success ? 'success' : 'failure'} receipt`, async () => {
  const store = await dirty(), controller = new AbortController()
  let receipt!: (ok: boolean) => void
  vi.mocked(personalLibrary.save).mockReturnValue(new Promise<boolean>(resolve => { receipt = resolve }))
  const creating = store.newPersonal(588, 'Cancelled new', { signal: controller.signal })
  const saving = store.resolveTransition('save')
  await vi.waitFor(() => expect(personalLibrary.save).toHaveBeenCalledOnce())
  controller.abort()
  expect(await creating).toBe(false); expect(store.transition).toBeNull()
  expect(await store.newPersonal(589, 'Not while old write is busy')).toBe(false)
  receipt(success); await saving
  expect(store.fit).toMatchObject({ id: fit.id, name: 'Unsaved old', shipId: 587 })
  expect(store.transition).toBeNull(); expect(store.transitionError).toBeNull(); expect(store.transitionBusy).toBe(false)
})

it('hull creation rejected Save retains the existing fit and the pending consent for cancel/retry', async () => {
  const store = await dirty(), before = state(store)
  vi.mocked(personalLibrary.save).mockResolvedValue(false)
  const creating = store.newPersonal(588, 'Pending')
  await store.resolveTransition('save')
  expect(state(store)).toBe(before); expect(store.transitionError?.key).toBe('draftGuard.saveFailed')
  expect(await store.newPersonal(589, 'Another')).toBe(false)
  await store.resolveTransition('cancel'); expect(await creating).toBe(false)
})
