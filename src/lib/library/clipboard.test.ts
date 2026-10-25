import { afterEach, expect, it, vi } from 'vitest'
import { CLIPBOARD_KEY, LibraryClipboard, copyPayload, type FitCopy } from './clipboard.svelte'
import { personalLibrary, type PersonalFit } from './personal.svelte'
import { WorkbenchStore } from '../workbench/store.svelte'
import { createRequire } from 'node:module'
const { validateFit } = createRequire(import.meta.url)('../../../desktop/personal-fits.cjs') as { validateFit(value: unknown): boolean }

const source: PersonalFit = { id: 'personal-synthetic', name: 'Local snapshot', notes: 'Notes', tags: ['opaque'],
  characterName: 'Pilot', characterId: 'gui-pilot', request: { schemaVersion: 'fit-eval-v1', hullTypeId: 587,
    modules: [{ rack: 'high', index: 1, typeId: 42, state: 'overload', chargeTypeId: 99 }], drones: [],
    cargo: [{ typeId: 34, quantity: 2 }, { typeId: 34, quantity: 7 }],
    skills: { defaultLevel: 5, levels: { 3300: 0 } }, implants: [10208], boosters: [9950] },
  share: { format: 'EVF4', hullTypeId: 587, name: 'Opaque share', notes: '', tags: [], pilot: 'Pilot',
    slots: [], drones: [], cargo: [{ typeId: 34, count: 2 }, { typeId: 34, count: 7 }], options: { capacitorHorizon: -0 } } }
function memory(initial: string | null = null) {
  let text = initial
  return { getItem: vi.fn(() => text), setItem: vi.fn((_key: string, value: string) => { text = value }) }
}
afterEach(() => { vi.unstubAllGlobals(); personalLibrary.fits = []; vi.restoreAllMocks() })

it('clones complete inputs and opaque share, strips fit identity only, and never exposes mutable clipboard state', () => {
  const original = structuredClone(source), clipboard = new LibraryClipboard(undefined)
  clipboard.copy({ ...original, revision: 4, updatedAt: 3, _workingDraft: true } as FitCopy)
  original.request.cargo![0]!.quantity = 999
  const first = clipboard.record([])!
  expect(first).toEqual({ ...source, name: source.name + ' · 副本', id: first.id })
  expect(first.id).toMatch(/^personal-[\da-f-]{36}$/)
  expect(validateFit(first)).toBe(true)
  expect(first).not.toHaveProperty('revision'); expect(first).not.toHaveProperty('_workingDraft')
  expect(first).not.toHaveProperty('updatedAt')
  expect(Object.is(first.share!.options!.capacitorHorizon, -0)).toBe(true)
  first.tags.push('changed'); first.request.cargo![0]!.quantity = 1000
  expect(clipboard.record([])!.tags).toEqual(source.tags)
  expect(clipboard.record([])!.request.cargo).toEqual(source.request.cargo)
})

it('uses old 110-character base and collision suffixes without translating opaque names or consuming clipboard', () => {
  const clipboard = new LibraryClipboard(undefined), base = '名'.repeat(110)
  clipboard.copy({ ...source, name: '名'.repeat(120) })
  const names = [base + ' · 副本', base + ' · 副本 2']
  const first = clipboard.record(names)!, second = clipboard.record(names)!
  expect(first.name).toBe(base + ' · 副本 3'); expect(second.name).toBe(first.name)
  expect(second.id).not.toBe(first.id)
})

it.each(['absent', 'null', 'duplicates'] as const)('retains %s cargo without normalization', kind => {
  const value = structuredClone(source)
  if (kind === 'absent') delete value.request.cargo
  if (kind === 'null') value.request.cargo = null
  const clipboard = new LibraryClipboard(undefined); clipboard.copy(value)
  expect(clipboard.record([])!.request).toEqual(value.request)
  expect(Object.hasOwn(clipboard.record([])!.request, 'cargo')).toBe(kind !== 'absent')
})

it('retains app session snapshots losslessly across a new store, without reading any legacy/system clipboard', () => {
  const storage = memory(), clipboard = new LibraryClipboard(storage)
  clipboard.copy(source)
  expect(storage.getItem).toHaveBeenCalledWith(CLIPBOARD_KEY)
  const reloaded = new LibraryClipboard(storage).record([])!
  expect(reloaded.request).toEqual(source.request)
  expect(Object.is(reloaded.share!.options!.capacitorHorizon, -0)).toBe(true)
  expect(reloaded.characterId).toBe('gui-pilot')
  expect(storage.setItem.mock.calls.every(([key]) => key === CLIPBOARD_KEY)).toBe(true)
})

it.each(['null', '{', JSON.stringify({ version: 2, value: source }), JSON.stringify({ version: 1, value: source }),
  JSON.stringify({ version: 1, value: { ...copyPayload(source), tags: [null] } }),
  JSON.stringify({ version: 1, value: { ...copyPayload(source), request: null } }), ' '.repeat(4 * 1024 * 1024 + 1)])(
  'ignores malformed/versioned/identity-bearing or oversized retained content %#', text => {
    const storage = memory(text), clipboard = new LibraryClipboard(storage)
    expect(clipboard.available).toBe(false); expect(clipboard.record([])).toBeNull()
    expect(storage.setItem).not.toHaveBeenCalled()
  })

it('blocked optional storage cannot break memory Copy/Paste', () => {
  const clipboard = new LibraryClipboard({ getItem() { throw Error('blocked') }, setItem() { throw Error('blocked') } })
  expect(clipboard.available).toBe(false); clipboard.copy(source)
  expect(clipboard.record([])!.request).toEqual(source.request)
})

it('retains all metadata already admitted by the fixed save contract across session reopen', () => {
  const storage = memory(), clipboard = new LibraryClipboard(storage)
  const record = { ...source, tags: Array.from({ length: 128 }, (_, i) => String(i) + 'x'.repeat(100)) }
  clipboard.copy(record)
  expect(new LibraryClipboard(storage).record([])!.tags).toEqual(record.tags)
  expect(validateFit(new LibraryClipboard(storage).record([]))).toBe(true)
})

it('captures the current dirty accepted snapshot, another saved row independently, and rejects deleted identities without effects', async () => {
  const write = vi.fn(), evaluate = vi.fn(async () => { throw Error('Synthetic unavailable') })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: write })
  const store = new WorkbenchStore(); store.engineClient = { evaluateFit: evaluate }
  await store.openPersonal(source)
  store.edit({ ...store.fit, notes: 'Dirty current', tags: ['working'] }, { key: 'workbenchTitle.notesChanged', params: {} })
  await new Promise(resolve => setTimeout(resolve, 0))
  const other = { ...structuredClone(source), id: 'personal-other', name: 'Other', notes: 'Other saved' }
  personalLibrary.fits = [source, other]
  const snapshot = store.snapshot(), past = [...store.past], revision = store.revision
  write.mockClear(); evaluate.mockClear()
  const copied = store.copyPersonal(source.id)!
  expect(copied.notes).toBe('Dirty current'); expect(copied.tags).toEqual(['working'])
  expect(copied.request).toEqual(source.request)
  expect(store.copyPersonal(other.id)).toEqual(copyPayload(other))
  expect(store.snapshot()).toEqual(snapshot); expect(store.past).toEqual(past)
  expect(store.revision).toBe(revision); expect(write).not.toHaveBeenCalled(); expect(evaluate).not.toHaveBeenCalled()
  store.edit({ ...store.fit, notes: 'Later edit' }, { key: 'workbenchTitle.notesChanged', params: {} })
  expect(copied.notes).toBe('Dirty current')
  store.undo()
  expect(store.snapshot()).toEqual(snapshot); expect(store.past).toEqual(past)
  // Copy itself never increments revision; the two explicit edits above do.
  expect(store.revision).toBeGreaterThanOrEqual(revision)
  store.editorDeleted = true
  expect(store.copyPersonal(source.id)).toBeNull(); expect(store.copyPersonal('personal-unknown')).toBeNull()
  expect(store.copyPersonal('example')).toBeNull()
})
