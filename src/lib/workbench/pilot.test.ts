import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WorkbenchStore } from './store.svelte'
import { metadata } from './drafts'
import { personalLibrary } from '../library/personal.svelte'
import type { GuiCharacter } from '../characters/model'
import type { FitResult } from '../engine/types'
import type { Availability, CatalogItem } from '../catalog/types'
import type { LoadoutPlan } from '../loadouts/model'

const pilot = (): GuiCharacter => ({ id: 'synthetic-pilot', name: 'Local {name} $&', folder: '',
  profile: { defaultLevel: 5, levels: { 3300: 0, 3311: 3 } } })
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(yes => { resolve = yes })
  return { promise, resolve }
}
beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  Object.defineProperty(personalLibrary, 'bridge', { configurable: true, value: {} })
  vi.spyOn(personalLibrary, 'select').mockResolvedValue(true)
  vi.spyOn(personalLibrary, 'save').mockResolvedValue(true)
  personalLibrary.error = null
})
afterEach(() => {
  vi.restoreAllMocks(); vi.unstubAllGlobals()
  Object.defineProperty(personalLibrary, 'bridge', { configurable: true, value: undefined })
})
describe('local pilot skill snapshot draft', () => {
  it('combines queued equipment, pilot identity and loadout validation in one saved/reopened fitting', async () => {
    const store = new WorkbenchStore(), lookup = deferred<Availability<CatalogItem>>()
    const plan: LoadoutPlan = { id: 'combined', name: 'Combined fixture', items: [
      { typeId: 19540, kind: 'implant', slot: 1 }, { typeId: 9950, kind: 'booster', slot: 1 },
    ] }
    await store.newPersonal(587, 'Combined fixture')
    store.catalogClient = { search: async () => ({ source: 'engine', items: [] }), type: () => lookup.promise,
      rack: async () => ({ status: 'unavailable', reason: 'synthetic' }), charges: async () => ({ status: 'available', value: [] }),
      requirements: async () => ({ status: 'available', value: [] }),
      loadout: async typeId => ({ status: 'available', value: { kind: typeId === 9950 ? 'booster' : 'implant', slot: 1 } }) }
    store.engineClient = { evaluateFit: vi.fn(async (): Promise<FitResult> => ({ schemaVersion: 'fit-eval-v1', items: {}, stats: { synthetic: 1 }, issues: [] })) }
    const equipment = store.requestEquipmentEdit({ typeId: 34, gesture: 'keyboard', target: { bay: 'cargo' } })
    const selection = store.selectCharacter(pilot()), applying = store.applyLoadout(plan), saving = store.savePersonal()
    expect(personalLibrary.save).not.toHaveBeenCalled()
    lookup.resolve({ status: 'available', value: { typeId: 34, name: 'Synthetic', englishName: 'Synthetic', groupId: 0, path: [] } })
    await equipment; await selection; expect(await applying).toBe(true); expect(await saving).toBe(true)
    const saved = vi.mocked(personalLibrary.save).mock.calls[0]![0]
    expect(saved).toMatchObject({ characterId: pilot().id, characterName: pilot().name,
      request: { skills: pilot().profile, implants: [19540], boosters: [9950], cargo: [{ typeId: 34, quantity: 1 }] } })
    const { schemaVersion, ...input } = saved.request
    expect(schemaVersion).toBe('fit-eval-v1')
    expect(store.engineClient.evaluateFit).toHaveBeenCalledWith(input)
    const reopened = new WorkbenchStore()
    await reopened.openPersonal(saved)
    expect(reopened.snapshot()).toEqual(store.snapshot())
    expect(reopened.dirty).toBe(false)
    store.undo(); expect(store.fit.characterId).toBe(pilot().id); expect(store.input.implants).toEqual([])
    store.undo(); expect(store.fit.characterId).toBeUndefined(); expect(store.input.cargo).toEqual([{ typeId: 34, quantity: 1 }])
    store.redo(); store.redo(); expect(store.snapshot()).toEqual(reopened.snapshot())
  })
  it('copies manual skills and identity without losing metadata, implants or explicit zero; undo/redo is atomic', async () => {
    const store = new WorkbenchStore(), person = pilot()
    await store.newPersonal(587, 'Synthetic fit')
    store.edit({ ...metadata(store.fit), notes: 'Unsaved notes', tags: ['unsaved'] }, { key: 'workbenchTitle.notesChanged', params: {} })
    store.fitting.input.implants = [123]; store.fitting.input.boosters = [456]
    const before = store.snapshot()
    await store.selectCharacter(person)
    const selected = store.snapshot()
    person.profile.levels[3300] = 5; person.name = 'Roster changed later'
    expect(store.fit.characterId).toBe('synthetic-pilot')
    expect(store.fit.characterName).toBe('Local {name} $&')
    expect(store.input.skills).toEqual({ defaultLevel: 5, levels: { 3300: 0, 3311: 3 } })
    expect(store.input.implants).toEqual([123]); expect(store.input.boosters).toEqual([456])
    expect(store.fit.notes).toBe('Unsaved notes'); expect(store.fit.tags).toEqual(['unsaved'])
    expect(store.dirty).toBe(true)
    store.undo(); expect(store.snapshot()).toEqual(before); expect(store.fit.characterId).toBeUndefined()
    store.redo(); expect(store.snapshot()).toEqual(selected)
  })
  it('saves and reopens the exact profile and local identity without consulting or writing the roster', async () => {
    const store = new WorkbenchStore()
    await store.newPersonal(587, 'Synthetic'); await store.selectCharacter(pilot())
    expect(await store.savePersonal()).toBe(true)
    const record = vi.mocked(personalLibrary.save).mock.calls[0]![0]
    expect(record.characterId).toBe(pilot().id)
    expect(record.request.skills).toEqual(pilot().profile)
    const reopened = new WorkbenchStore()
    await reopened.openPersonal(record)
    expect(reopened.input.skills).toEqual(pilot().profile)
    expect(reopened.fit.characterId).toBe(pilot().id); expect(reopened.dirty).toBe(false)
    expect(localStorage.setItem).not.toHaveBeenCalled()
  })
  it('keeps the selected draft and history on evaluation or persistence failure', async () => {
    const store = new WorkbenchStore()
    await store.newPersonal(587, 'Synthetic'); await store.selectCharacter(pilot())
    const selected = store.snapshot(), past = JSON.parse(JSON.stringify(store.past))
    await store.computation.update({ input: store.input, client: { evaluateFit: async () => { throw new Error('Synthetic failure') } } })
    vi.mocked(personalLibrary.save).mockResolvedValueOnce(false)
    expect(await store.savePersonal()).toBe(false)
    expect(store.snapshot()).toEqual(selected); expect(store.past).toEqual(past); expect(store.dirty).toBe(true)
    expect(store.computation.result).toBeNull()
  })
  it('does not let a late evaluation for the old pilot replace the new result', async () => {
    const store = new WorkbenchStore(), old = deferred<FitResult>()
    const client = { evaluateFit: vi.fn().mockReturnValueOnce(old.promise).mockResolvedValueOnce({ items: {}, stats: { synthetic: 22 }, issues: [] }) }
    const pending = store.computation.update({ input: store.input, client })
    await store.selectCharacter(pilot())
    await store.computation.update({ input: store.input, client })
    old.resolve({ items: {}, stats: { synthetic: 11 }, issues: [] }); await pending
    expect(client.evaluateFit.mock.calls[1]![0].skills).toEqual(pilot().profile)
    expect(store.evaluation?.stats.synthetic).toBe(22)
  })
  it('rejects invalid profiles without changing input, identity, history or saved data', async () => {
    const store = new WorkbenchStore(), before = store.snapshot()
    await store.selectCharacter({ ...pilot(), profile: { defaultLevel: 6, levels: {} } })
    expect(store.snapshot()).toEqual(before); expect(store.past).toEqual([])
    expect(personalLibrary.save).not.toHaveBeenCalled()
  })
  it('queues selection after an in-flight equipment lookup and saves both edits, not an older fitting', async () => {
    const store = new WorkbenchStore(), lookup = deferred<Availability<CatalogItem>>()
    await store.newPersonal(587, 'Synthetic')
    store.catalogClient = { search: async () => ({ source: 'engine', items: [] }), type: () => lookup.promise,
      rack: async () => ({ status: 'unavailable', reason: 'synthetic' }), charges: async () => ({ status: 'available', value: [] }),
      requirements: async () => ({ status: 'available', value: [] }) }
    const equipment = store.requestEquipmentEdit({ typeId: 34, gesture: 'keyboard', target: { bay: 'cargo' } })
    await Promise.resolve()
    const selection = store.selectCharacter(pilot()), saving = store.savePersonal()
    expect(store.fit.characterId).toBeUndefined(); expect(personalLibrary.save).not.toHaveBeenCalled()
    lookup.resolve({ status: 'available', value: { typeId: 34, name: 'Synthetic', englishName: 'Synthetic', groupId: 0, path: [] } })
    await equipment; await selection; expect(await saving).toBe(true)
    const record = vi.mocked(personalLibrary.save).mock.calls[0]![0]
    expect(record.characterId).toBe(pilot().id); expect(record.request.skills).toEqual(pilot().profile)
    expect(record.request.cargo).toEqual([{ typeId: 34, quantity: 1 }])
  })
  it('keeps a newer pilot dirty when an earlier save is acknowledged', async () => {
    const store = new WorkbenchStore(), ack = deferred<boolean>()
    await store.newPersonal(587, 'Synthetic'); await store.selectCharacter(pilot())
    vi.mocked(personalLibrary.save).mockReturnValueOnce(ack.promise)
    const save = store.savePersonal()
    await store.selectCharacter({ ...pilot(), id: 'another-local-pilot', name: 'Another', profile: { defaultLevel: 0, levels: { 3300: 2 } } })
    ack.resolve(true); expect(await save).toBe(true)
    expect(store.fit.characterId).toBe('another-local-pilot')
    expect(store.input.skills).toEqual({ defaultLevel: 0, levels: { 3300: 2 } }); expect(store.dirty).toBe(true)
    store.undo(); expect(store.fit.characterId).toBe(pilot().id); expect(store.dirty).toBe(false)
  })
  it('cancels queued pilot selection with undo without publishing a late skills or identity edit', async () => {
    const store = new WorkbenchStore(), before = store.snapshot()
    const selection = store.selectCharacter(pilot())
    store.undo(); await selection
    expect(store.snapshot()).toEqual(before); expect(store.past).toEqual([]); expect(store.dirty).toBe(false)
  })
})
