import { afterEach, describe, expect, it, vi } from 'vitest'
import { WorkbenchStore } from './store.svelte'
import { metadata } from './drafts'
import { personalLibrary, type PersonalFit } from '../library/personal.svelte'
import codes from '../share/fixtures.json'
import { decodeFitCodes, fittingFromShare } from '../share/codec'
import { engineInput } from './fitting'

const fixture = (): PersonalFit => ({ id: 'personal-12345678-1234-1234-1234-123456789abc', name: 'Fixture Rifter',
  notes: 'Saved notes', tags: ['Fixture'], characterName: 'Fixture pilot', characterId: 'fixture-pilot',
  request: { schemaVersion: 'fit-eval-v1', hullTypeId: 587, modules: [], drones: [], cargo: null,
    implants: [], boosters: [], skills: { defaultLevel: 0, levels: {} } } })
function setup() {
  Object.defineProperty(personalLibrary, 'bridge', { value: {}, configurable: true })
  const select = vi.spyOn(personalLibrary, 'select').mockResolvedValue(true)
  const save = vi.spyOn(personalLibrary, 'save').mockResolvedValue(true)
  const notes = vi.spyOn(personalLibrary, 'notes').mockResolvedValue(true)
  const record = fixture(); personalLibrary.fits = [record]
  const store = new WorkbenchStore(); void store.openPersonal(record)
  return { record, store, save, notes, select }
}
const edit = (store: WorkbenchStore, notes: string) => store.edit({ ...metadata(store.fit), notes }, { key: 'workbenchTitle.notesChanged', params: {} })
const state = (store: WorkbenchStore) => JSON.stringify({ draft: store.snapshot(), past: store.past, future: store.future,
  revision: store.revision, inputVersion: store.computation.inputVersion, dirty: store.dirty, selected: store.selectedTarget })
afterEach(() => {
  vi.restoreAllMocks(); personalLibrary.fits = []; personalLibrary.error = null
  Object.defineProperty(personalLibrary, 'bridge', { value: undefined, configurable: true })
})

describe('Library explicit notes receipt ownership (isolated synthetic persistence)', () => {
  it('saves complete current dirty input and character metadata, preserving both history stacks and editor selection', async () => {
    const { record, store, save, select } = setup()
    store.fitting.input.implants = [10208]; store.fitting.input.boosters = [9950]
    edit(store, 'Working notes'); edit(store, 'Redo notes'); store.undo()
    const input = structuredClone(store.input), past = JSON.stringify(store.past), future = JSON.stringify(store.future)
    select.mockClear()
    expect(await store.saveLibraryNotes(record.id, '  Multiline\n<b>{notes} $&</b>  ')).toBe(true)
    expect(save).toHaveBeenCalledExactlyOnceWith({ ...record, notes: 'Multiline\n<b>{notes} $&</b>', request: { ...input, schemaVersion: 'fit-eval-v1' } })
    expect(store.fit.notes).toBe('Multiline\n<b>{notes} $&</b>'); expect(store.input).toEqual(input)
    expect(JSON.stringify(store.past)).toBe(past); expect(JSON.stringify(store.future)).toBe(future)
    expect(store.dirty).toBe(false); expect(select).not.toHaveBeenCalled()
    store.undo(); expect(store.dirty).toBe(true)
    store.redo(); expect(store.fit.notes).toBe('Multiline\n<b>{notes} $&</b>'); expect(store.dirty).toBe(false)
  })

  it.each(['', 'x'.repeat(4000)])('accepts empty and exactly max-length notes', async value => {
    const { store, record, save } = setup()
    expect(await store.saveLibraryNotes(record.id, value)).toBe(true)
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ notes: value }))
    expect(store.fit.notes).toBe(value); expect(store.dirty).toBe(false)
  })

  it('retains complete portable content alongside the captured full engine request', async () => {
    const { store, record, save } = setup()
    const share = await decodeFitCodes(codes.extended4)
    const portable = { ...record, share, request: { ...engineInput(fittingFromShare(share)), schemaVersion: 'fit-eval-v1' as const } }
    await store.openPersonal(portable)
    expect(await store.saveLibraryNotes(record.id, 'Portable notes')).toBe(true)
    expect(save).toHaveBeenCalledExactlyOnceWith({ ...portable, notes: 'Portable notes' })
    expect(store.fitting.share).toEqual(share)
  })

  it('uses the guarded other-row operation without current draft/history/selection changes', async () => {
    const { store, record, save, notes, select } = setup()
    const other = { ...record, id: record.id.replace('abc', 'abd') }; personalLibrary.fits.push(other)
    edit(store, 'Keep dirty'); const before = state(store); select.mockClear()
    expect(await store.saveLibraryNotes(other.id, ' Other notes ')).toBe(true)
    expect(notes).toHaveBeenCalledExactlyOnceWith(other.id, 'Other notes')
    expect(save).not.toHaveBeenCalled(); expect(select).not.toHaveBeenCalled(); expect(state(store)).toBe(before)
    expect(personalLibrary.fits[0]?.id).toBe(other.id)
  })

  it('saves a never-saved personal row only when explicitly requested', async () => {
    const { store, save } = setup()
    await store.newPersonal(587, 'New row'); const id = store.fit.id
    expect(save).not.toHaveBeenCalled()
    expect(await store.saveLibraryNotes(id, 'First save')).toBe(true)
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id, name: 'New row', notes: 'First save' }))
    expect(store.dirty).toBe(false)
  })

  it('failed full save keeps all draft state/history and releases the single-flight guard', async () => {
    const { store, record, save } = setup()
    edit(store, 'Unsaved'); const before = state(store); save.mockResolvedValue(false)
    expect(await store.saveLibraryNotes(record.id, 'Rejected notes')).toBe(false)
    expect(state(store)).toBe(before); expect(store.saving).toBe(false)
    save.mockResolvedValue(true); expect(await store.saveLibraryNotes(record.id, 'Retry')).toBe(true)
    expect(save).toHaveBeenCalledTimes(2)
  })

  it.each(['edit', 'undo-return', 'reopen', 'switch'] as const)('late receipt cannot replace newer %s ownership', async kind => {
    const { store, record, save } = setup()
    let release!: (ok: boolean) => void
    save.mockReturnValue(new Promise(resolve => { release = resolve }))
    const pending = store.saveLibraryNotes(record.id, 'Old submitted notes')
    if (kind === 'edit' || kind === 'undo-return') { edit(store, 'Newer notes'); if (kind === 'undo-return') store.undo() }
    else {
      const opened = store.openPersonal({ ...record, id: kind === 'switch' ? record.id.replace('abc', 'abd') : record.id, notes: 'Replacement lifetime' })
      await store.resolveTransition('discard'); expect(await opened).toBe(true)
    }
    const before = state(store)
    release(true); expect(await pending).toBe(true)
    const after = JSON.parse(state(store)), original = JSON.parse(before)
    for (const key of ['draft', 'past', 'future', 'revision', 'inputVersion', 'selected']) expect(after[key]).toEqual(original[key])
    expect(store.dirty).toBe(kind === 'edit' || kind === 'undo-return')
  })

  it('waits for earlier pending equipment work and never cancels newer pending work on receipt', async () => {
    const { store, record, save } = setup()
    let lookup!: () => void, receipt!: (ok: boolean) => void
    let blocked = new Promise<void>(resolve => { lookup = resolve })
    store.catalogClient = { ...store.catalogClient, type: async typeId => {
      await blocked; return { status: 'available', value: { typeId, name: 'Fixture cargo', englishName: 'Fixture cargo', groupId: 0, path: [] } }
    } }
    const prior = store.requestEquipmentEdit({ typeId: 34, gesture: 'keyboard', target: { bay: 'cargo' } })
    save.mockReturnValue(new Promise(resolve => { receipt = resolve }))
    const pending = store.saveLibraryNotes(record.id, 'Submitted')
    expect(save).not.toHaveBeenCalled(); lookup(); await prior
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ request: expect.objectContaining({ cargo: [{ typeId: 34, quantity: 1 }] }) }))
    blocked = new Promise<void>(resolve => { lookup = resolve })
    const next = store.requestEquipmentEdit({ typeId: 35, gesture: 'keyboard', target: { bay: 'cargo' } })
    receipt(true); expect(await pending).toBe(true)
    lookup(); await next
    expect(store.fit.notes).toBe(record.notes); expect(store.input.cargo).toHaveLength(2); expect(store.dirty).toBe(true)
    store.undo(); expect(store.input.cargo).toHaveLength(1)
  })

  it('retires a waiting save if its draft lifetime is discarded before capture', async () => {
    const { store, record, save } = setup()
    store.catalogClient = { ...store.catalogClient, type: () => new Promise(() => {}) }
    void store.requestEquipmentEdit({ typeId: 34, gesture: 'keyboard', target: { bay: 'cargo' } })
    const pending = store.saveLibraryNotes(record.id, 'Not submitted')
    const switching = store.openPersonal({ ...record, notes: 'New lifetime' })
    await store.resolveTransition('discard'); await switching
    expect(await pending).toBe(false); expect(save).not.toHaveBeenCalled()
  })

  it('rejects read-only/missing/oversize/deleted/busy targets without IPC', async () => {
    const { store, record, save, notes } = setup()
    for (const [id, value] of [['example-1', 'Notes'], ['personal-missing', 'Notes'], [record.id, 'x'.repeat(4001)]]) {
      expect(await store.saveLibraryNotes(id!, value!)).toBe(false)
    }
    store.editorDeleted = true; expect(await store.saveLibraryNotes(record.id, 'Notes')).toBe(false)
    store.editorDeleted = false; store.saving = true; expect(await store.saveLibraryNotes(record.id, 'Notes')).toBe(false)
    expect(save).not.toHaveBeenCalled(); expect(notes).not.toHaveBeenCalled()
  })
})
