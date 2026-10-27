import { afterEach, describe, expect, it, vi } from 'vitest'
import { WorkbenchStore } from './store.svelte'
import { metadata } from './drafts'
import { personalLibrary, type PersonalFit } from '../library/personal.svelte'

const first = (): PersonalFit => ({ id: 'personal-12345678-1234-1234-1234-123456789abc', name: 'Synthetic saved name', notes: '', tags: [], characterName: '',
  request: { schemaVersion: 'fit-eval-v1', hullTypeId: 587, modules: [], drones: [], cargo: null, implants: [], boosters: [], skills: { defaultLevel: 0, levels: {} } } })
function desktop() {
  Object.defineProperty(personalLibrary, 'bridge', { value: {}, configurable: true })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  const select = vi.spyOn(personalLibrary, 'select').mockResolvedValue(true)
  const save = vi.spyOn(personalLibrary, 'save').mockResolvedValue(true)
  const rename = vi.spyOn(personalLibrary, 'rename').mockResolvedValue(true)
  const record = first(); personalLibrary.fits = [record]
  const store = new WorkbenchStore(); void store.openPersonal(record)
  return { store, record, select, save, rename }
}
afterEach(() => {
  vi.restoreAllMocks(); vi.unstubAllGlobals()
  personalLibrary.fits = []; personalLibrary.error = null
  Object.defineProperty(personalLibrary, 'bridge', { value: undefined, configurable: true })
})

describe('Library explicit rename ownership (synthetic IPC)', () => {
  it('saves the complete dirty working snapshot and resets only its acknowledged matching editor history', async () => {
    const { store, save, record } = desktop()
    store.fitting.input.implants = [10208]; store.fitting.input.boosters = [9950]
    store.edit({ ...metadata(store.fit), notes: 'Unsaved notes', tags: ['Opaque'] }, { key: 'workbenchTitle.notesChanged', params: {} })
    expect(store.dirty).toBe(true)
    const input = structuredClone(store.input)
    expect(await store.renamePersonal(record.id, '  Renamed  ')).toBe(true)
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: record.id, name: 'Renamed', notes: 'Unsaved notes', tags: ['Opaque'],
      request: { ...input, schemaVersion: 'fit-eval-v1' } }))
    expect(store.fit.name).toBe('Renamed'); expect(store.input).toEqual(input)
    expect(store.past).toEqual([]); expect(store.future).toEqual([]); expect(store.dirty).toBe(false)
  })

  it('uses the metadata-only atomic operation for another row without touching current input/history/selection', async () => {
    const { store, record, save, rename, select } = desktop()
    const other = { ...record, id: record.id.replace('abc', 'abd') }; personalLibrary.fits.push(other)
    store.edit({ ...metadata(store.fit), notes: 'Keep dirty' }, { key: 'workbenchTitle.notesChanged', params: {} })
    const before = JSON.stringify({ draft: store.snapshot(), past: store.past, future: store.future, revision: store.revision })
    select.mockClear()
    expect(await store.renamePersonal(other.id, 'Other renamed')).toBe(true)
    expect(rename).toHaveBeenCalledExactlyOnceWith(other.id, 'Other renamed')
    expect(save).not.toHaveBeenCalled(); expect(select).not.toHaveBeenCalled()
    expect(JSON.stringify({ draft: store.snapshot(), past: store.past, future: store.future, revision: store.revision })).toBe(before)
    expect(store.dirty).toBe(true)
  })

  it('retains the original name, unsaved metadata and undo/redo after failed save', async () => {
    const { store, record, save } = desktop()
    store.edit({ ...metadata(store.fit), notes: 'Do not lose' }, { key: 'workbenchTitle.notesChanged', params: {} })
    const before = JSON.stringify({ snapshot: store.snapshot(), past: store.past, future: store.future, revision: store.revision })
    save.mockResolvedValue(false)
    expect(await store.renamePersonal(record.id, 'Not persisted')).toBe(false)
    expect(JSON.stringify({ snapshot: store.snapshot(), past: store.past, future: store.future, revision: store.revision })).toBe(before)
    expect(store.dirty).toBe(true); expect(store.saving).toBe(false)
  })

  it('keeps edits made after submission dirty, instead of replacing them with the rename receipt', async () => {
    const { store, record, save } = desktop()
    let release!: (ok: boolean) => void
    save.mockReturnValue(new Promise(resolve => { release = resolve }))
    const pending = store.renamePersonal(record.id, 'Submitted name')
    store.edit({ ...metadata(store.fit), notes: 'After write started' }, { key: 'workbenchTitle.notesChanged', params: {} })
    const past = JSON.stringify(store.past)
    release(true); expect(await pending).toBe(true)
    expect(store.fit.name).toBe(record.name); expect(store.fit.notes).toBe('After write started')
    expect(store.dirty).toBe(true); expect(JSON.stringify(store.past)).toBe(past)
    expect(store.personalStatus?.key).toBe('personal.unsaved')
  })

  it('does not restore an old receipt into a reopened draft of the same id', async () => {
    const { store, record, save } = desktop()
    let release!: (ok: boolean) => void
    save.mockReturnValue(new Promise(resolve => { release = resolve }))
    const pending = store.renamePersonal(record.id, 'Old lifetime')
    const opened = store.openPersonal({ ...record, name: 'Replacement lifetime' })
    await store.resolveTransition('discard'); expect(await opened).toBe(true)
    release(true); expect(await pending).toBe(true)
    expect(store.fit.name).toBe('Replacement lifetime'); expect(store.dirty).toBe(false)
  })

  it('does not cancel an equipment edit requested after the rename write began', async () => {
    const { store, record, save, select } = desktop()
    let receipt!: (ok: boolean) => void, lookup!: () => void
    save.mockReturnValue(new Promise(resolve => { receipt = resolve }))
    const blocked = new Promise<void>(resolve => { lookup = resolve })
    store.catalogClient = { ...store.catalogClient, type: async typeId => {
      await blocked
      return { status: 'available', value: { typeId, name: 'Synthetic cargo', englishName: 'Synthetic cargo', groupId: 0, path: [] } }
    } }
    const pending = store.renamePersonal(record.id, 'Submitted name')
    select.mockClear()
    const editing = store.requestEquipmentEdit({ typeId: 34, gesture: 'keyboard', target: { bay: 'cargo' } })
    // Its asynchronous lookup has not changed the snapshot yet.
    expect(store.input.cargo).toBeNull(); expect(store.dirty).toBe(true)
    receipt(true); expect(await pending).toBe(true)
    lookup(); await editing
    expect(store.input.cargo).toEqual([{ typeId: 34, quantity: 1 }])
    expect(store.fit.name).toBe(record.name); expect(store.dirty).toBe(true)
    expect(select).not.toHaveBeenCalled(); expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ name: 'Submitted name', request: expect.objectContaining({ cargo: null }) }))
    expect(store.past).toHaveLength(1)
    store.undo(); expect(store.input.cargo).toBeNull(); expect(store.future).toHaveLength(1)
  })

  it('preserves newer undo/redo history even when its values return to the submitted snapshot', async () => {
    const { store, record, save, select } = desktop()
    let receipt!: (ok: boolean) => void
    save.mockReturnValue(new Promise(resolve => { receipt = resolve }))
    const pending = store.renamePersonal(record.id, 'Submitted name')
    store.edit({ ...metadata(store.fit), notes: 'Newer edit' }, { key: 'workbenchTitle.notesChanged', params: {} })
    store.undo()
    const before = JSON.stringify({ draft: store.snapshot(), past: store.past, future: store.future, revision: store.revision })
    select.mockClear()
    receipt(true); expect(await pending).toBe(true)
    expect(JSON.stringify({ draft: store.snapshot(), past: store.past, future: store.future, revision: store.revision })).toBe(before)
    expect(select).not.toHaveBeenCalled(); expect(store.dirty).toBe(true)
    store.redo(); expect(store.fit.notes).toBe('Newer edit')
  })

  it('waits for pending equipment edits before capturing the current rename request', async () => {
    const { store, record, save } = desktop()
    let release!: () => void
    const blocked = new Promise<void>(resolve => { release = resolve })
    store.catalogClient = { ...store.catalogClient, type: async typeId => {
      await blocked
      return { status: 'available', value: { typeId, name: 'Synthetic cargo', englishName: 'Synthetic cargo', groupId: 0, path: [] } }
    } }
    const edit = store.requestEquipmentEdit({ typeId: 34, gesture: 'keyboard', target: { bay: 'cargo' } })
    const pending = store.renamePersonal(record.id, 'After equipment')
    expect(save).not.toHaveBeenCalled()
    release(); await edit; expect(await pending).toBe(true)
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ request: expect.objectContaining({ cargo: [{ typeId: 34, quantity: 1 }] }) }))
  })

  it('rejects missing/read-only rows, empty/too-long names and overlapping writes before any IPC', async () => {
    const { store, save, rename, record } = desktop()
    for (const [id, name] of [[record.id, ' '], [record.id, 'x'.repeat(121)], ['example-1', 'Name'], ['personal-missing', 'Name']]) {
      expect(await store.renamePersonal(id!, name!)).toBe(false)
    }
    store.saving = true; expect(await store.renamePersonal(record.id, 'Busy')).toBe(false)
    expect(save).not.toHaveBeenCalled(); expect(rename).not.toHaveBeenCalled()
  })
})
