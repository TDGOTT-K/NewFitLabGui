import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WorkbenchStore } from './store.svelte'
import { emptyFitting } from './fitting'
import type { CatalogClient, Availability, LoadoutSlot } from '../catalog/types'
import type { FitResult } from '../engine/types'
import type { LoadoutPlan } from '../loadouts/model'
import { personalLibrary } from '../library/personal.svelte'
import { HostClientError } from '../engine/host-contract'

const plan: LoadoutPlan = { id: 'synthetic-plan', name: 'Independent', items: [
  { typeId: 19540, kind: 'implant', slot: 1 }, { typeId: 9950, kind: 'booster', slot: 1 },
] }
const result: FitResult = { schemaVersion: 'fit-eval-v1', items: {}, stats: { 'hp.shield': 360 }, issues: [] }
const catalog = { loadout: vi.fn(async (typeId: number) => ({ status: 'available', value: {
  kind: typeId === 9950 ? 'booster' : 'implant', slot: 1,
} })) } as unknown as CatalogClient
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(yes => { resolve = yes })
  return { promise, resolve }
}
function store() {
  const s = new WorkbenchStore()
  s.fitting = emptyFitting(587); s.catalogClient = catalog
  s.engineClient = { evaluateFit: vi.fn(async () => structuredClone(result)) }
  return s
}
beforeEach(() => { vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} }) })
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); Object.defineProperty(personalLibrary, 'bridge', { value: undefined, configurable: true }) })

describe('ordered loadout application', () => {
  it('does not enqueue a picker action whose owner is already disconnected', async () => {
    const s = store(), controller = new AbortController(), before = s.snapshot(), revision = s.revision
    controller.abort()
    expect(await s.applyLoadout(plan, { signal: controller.signal })).toBe(false)
    expect(s.revision).toBe(revision); expect(s.snapshot()).toEqual(before)
    expect(s.engineClient.evaluateFit).not.toHaveBeenCalled()
  })
  it('picker cancellation releases only its own metadata request and leaves later queued work usable', async () => {
    const s = store(), pending = deferred<Availability<LoadoutSlot>>(), controller = new AbortController()
    s.catalogClient = { ...catalog, loadout: vi.fn(() => pending.promise) }
    const before = s.snapshot(), first = s.applyLoadout(plan, { signal: controller.signal })
    await vi.waitFor(() => expect(s.catalogClient.loadout).toHaveBeenCalledTimes(1))
    const second = s.applyLoadout(null)
    controller.abort(); expect(await first).toBe(false); expect(await second).toBe(true)
    expect(s.engineClient.evaluateFit).toHaveBeenCalledTimes(1)
    pending.resolve({ status: 'available', value: { kind: 'implant', slot: 1 } })
    await Promise.resolve(); await Promise.resolve()
    expect(s.input.implants).toEqual([]); expect(s.input.boosters).toEqual([])
    expect(s.snapshot().fitting).toEqual(before.fitting)
    expect(s.engineClient.evaluateFit).toHaveBeenCalledTimes(1)
  })
  it('picker cancellation during evaluation prevents late commit and releases the next queued action', async () => {
    const s = store(), pending = deferred<FitResult>(), controller = new AbortController(), before = s.snapshot()
    let calls = 0
    s.engineClient = { evaluateFit: vi.fn(() => ++calls === 1 ? pending.promise : Promise.resolve(result)) }
    const first = s.applyLoadout(plan, { signal: controller.signal })
    await vi.waitFor(() => expect(s.engineClient.evaluateFit).toHaveBeenCalledTimes(1))
    const second = s.applyLoadout(null)
    controller.abort(); expect(await first).toBe(false); expect(await second).toBe(true)
    const after = s.snapshot(), history = JSON.parse(JSON.stringify(s.past))
    pending.resolve(result); await Promise.resolve(); await Promise.resolve()
    expect(s.snapshot()).toEqual(after); expect(s.past).toEqual(history)
    expect(s.snapshot().fitting).toEqual(before.fitting)
  })
  it('an aborted queued picker lets the preceding edit finish before the following edit', async () => {
    const s = store(), started = deferred<void>(), release = deferred<FitResult>()
    const controller = new AbortController(), before = s.snapshot()
    const pilot = { id: 'following-pilot', name: 'Following pilot', profile: { defaultLevel: 5, levels: { 3300: 0 } } }
    const evaluateFit = vi.fn(() => {
      started.resolve()
      return release.promise
    })
    s.engineClient = { evaluateFit }
    const preceding = s.applyLoadout(plan)
    await started.promise
    const picker = s.applyLoadout(null, { signal: controller.signal })
    controller.abort()
    expect(await picker).toBe(false)
    const following = s.selectCharacter(pilot)
    // Flush runnable promise continuations while the predecessor is still held.
    await new Promise<void>(resolve => setImmediate(resolve))
    const whileHeld = s.snapshot()
    release.resolve(result)
    expect(await preceding).toBe(true)
    await following

    expect(whileHeld).toEqual(before)
    expect(evaluateFit).toHaveBeenCalledTimes(1)
    expect(s.input).toMatchObject({ implants: [19540], boosters: [9950], skills: pilot.profile })
    expect(s.fit.characterId).toBe(pilot.id)
    expect(s.past).toHaveLength(2)
    s.undo()
    expect(s.input).toMatchObject({ implants: [19540], boosters: [9950], skills: before.fitting.input.skills })
    s.undo()
    expect(s.snapshot()).toEqual(before)
  })
  it.each(['pilot-first', 'loadout-first'] as const)('preserves queued local pilot identity and loadout snapshots through undo/redo: %s', async order => {
    const s = store(), pending = deferred<FitResult>()
    const pilot = { id: 'synthetic-local-pilot', name: 'Local pilot', profile: { defaultLevel: 5, levels: { 3300: 0 } } }
    const before = s.snapshot()
    s.engineClient = { evaluateFit: vi.fn(() => pending.promise) }
    const first = order === 'pilot-first' ? s.selectCharacter(pilot) : s.applyLoadout(plan)
    const second = order === 'pilot-first' ? s.applyLoadout(plan) : s.selectCharacter(pilot)
    await vi.waitFor(() => expect(s.engineClient.evaluateFit).toHaveBeenCalledTimes(1))
    pending.resolve(result)
    await first; await second
    expect(s.input).toMatchObject({ implants: [19540], boosters: [9950], skills: pilot.profile })
    expect(s.fit).toMatchObject({ characterId: pilot.id, characterName: pilot.name })
    const combined = s.snapshot()
    const evaluated = vi.mocked(s.engineClient.evaluateFit).mock.calls[0]![0]
    expect(evaluated.skills).toEqual(order === 'pilot-first' ? pilot.profile : before.fitting.input.skills)
    expect(evaluated.implants).toEqual([19540]); expect(evaluated.boosters).toEqual([9950])
    s.undo(); s.undo(); expect(s.snapshot()).toEqual(before)
    s.redo(); s.redo(); expect(s.snapshot()).toEqual(combined)
  })
  it('validates the complete candidate, clones snapshot, preserves unrelated fields and supports undo/redo/clear', async () => {
    const s = store()
    s.fitting.cargo = [{ typeId: 34, count: 2 }]
    s.fitting.input.skills.levels = { 3300: 0 }
    const before = s.snapshot()
    const selected = structuredClone(plan)
    expect(await s.applyLoadout(selected)).toBe(true)
    selected.items[0]!.typeId = 999
    expect(s.input.implants).toEqual([19540]); expect(s.input.boosters).toEqual([9950])
    expect(s.input.skills.levels).toEqual({ 3300: 0 })
    expect(s.engineClient.evaluateFit).toHaveBeenCalledWith(s.input)
    s.undo(); expect(s.snapshot()).toEqual(before)
    s.redo(); expect(s.input.implants).toEqual([19540])
    expect(await s.applyLoadout(null)).toBe(true)
    expect(s.input.implants).toEqual([]); expect(s.input.boosters).toEqual([])
    s.undo(); expect(s.input.boosters).toEqual([9950])
  })
  it.each(['rejected', 'unavailable', 'empty', 'error', 'timeout'] as const)('retains complete original draft/history on %s without exposing diagnostics', async failure => {
    const s = store(), before = s.snapshot()
    s.engineClient = { evaluateFit: vi.fn(async (): Promise<FitResult> => {
      if (failure === 'timeout') throw new HostClientError('ENGINE_TIMEOUT', 'private stderr')
      if (failure === 'rejected') throw new Error('private path')
      if (failure === 'unavailable') return { ...result, schemaVersion: undefined }
      if (failure === 'empty') return { ...result, items: {}, stats: {} }
      return { ...result, issues: [{ severity: 'error', code: 'INVALID', path: 'implant:0', message: 'provider diagnostic' }] }
    }) }
    expect(await s.applyLoadout(plan)).toBe(false)
    expect(s.snapshot()).toEqual(before); expect(s.past).toHaveLength(0)
    expect(JSON.stringify(s.message)).not.toMatch(/private|stderr|provider/)
    expect(plan.items[0]!.typeId).toBe(19540)
  })
  it('rejects missing or changed metadata before evaluating, keeps portable imports immutable', async () => {
    const s = store()
    expect(await s.applyLoadout({ ...plan, items: [{ ...plan.items[0]!, slot: 2 }] })).toBe(false)
    expect(s.engineClient.evaluateFit).not.toHaveBeenCalled()
    s.fitting.share = {} as NonNullable<typeof s.fitting.share>
    expect(await s.applyLoadout(plan)).toBe(false)
    expect(s.engineClient.evaluateFit).not.toHaveBeenCalled()
    expect(s.message).toMatchObject({ key: 'fitting.importImmutable' })
  })
  it('commits warnings but does not manufacture or silence rule outcomes', async () => {
    const s = store()
    s.engineClient = { evaluateFit: vi.fn(async (): Promise<FitResult> => ({ ...result, issues: [{ severity: 'warning', code: 'SKILL', path: null, message: 'Host warning' }] })) }
    expect(await s.applyLoadout(plan)).toBe(true)
  })
  it('cancels a late evaluation on undo without publishing a success', async () => {
    const s = store(), pending = deferred<FitResult>(), before = s.snapshot()
    s.engineClient = { evaluateFit: vi.fn(() => pending.promise) }
    const apply = s.applyLoadout(plan)
    await vi.waitFor(() => expect(s.engineClient.evaluateFit).toHaveBeenCalledTimes(1))
    s.undo()
    expect(await apply).toBe(false)
    pending.resolve(result)
    await Promise.resolve(); await Promise.resolve()
    expect(s.snapshot()).toEqual(before); expect(s.past).toHaveLength(0)
  })
  it('serializes queued applications against latest fitting and cancels on catalog replacement', async () => {
    const s = store(), first = deferred<Availability<LoadoutSlot>>()
    s.catalogClient = { ...catalog, loadout: vi.fn(typeId => typeId === 19540 ? first.promise : catalog.loadout!(typeId)) }
    const a = s.applyLoadout(plan), b = s.applyLoadout(null)
    await vi.waitFor(() => expect(s.catalogClient.loadout).toHaveBeenCalledTimes(1))
    first.resolve({ status: 'available', value: { kind: 'implant', slot: 1 } })
    expect(await a).toBe(true); expect(await b).toBe(true)
    expect(s.input.implants).toEqual([])
    const other = deferred<Availability<LoadoutSlot>>()
    s.catalogClient = { ...catalog, loadout: () => other.promise }
    const late = s.applyLoadout(plan)
    s.catalogClient = catalog
    expect(await late).toBe(false)
    other.resolve({ status: 'available', value: { kind: 'implant', slot: 1 } })
    expect(s.input.implants).toEqual([])
  })
  it('waits for application on save, reopens exact ID arrays and leaves saved snapshots independent', async () => {
    const s = store(), pending = deferred<FitResult>(), records: unknown[] = []
    const bridge = {
      list: async () => ({ ok: true, library: { version: 1, selectedId: null, fits: [] } }),
      save: vi.fn(async (fit: unknown) => { records.push(structuredClone(fit)); return { ok: true, library: { version: 1, selectedId: null, fits: [fit] } } }),
      select: async () => ({ ok: true, library: { version: 1, selectedId: null, fits: records } }),
    }
    Object.defineProperty(personalLibrary, 'bridge', { value: bridge, configurable: true })
    s.engineClient = { evaluateFit: () => pending.promise }
    const source = { created: 1, changed: 2 }
    const fittingSkills = structuredClone(s.input.skills)
    const withPilot: LoadoutPlan = { ...plan, pilot: { name: 'Calculation pilot', profile: { defaultLevel: 5, levels: { 3300: 0 } } } }
    const applying = s.applyLoadout(withPilot, { source }), saving = s.savePersonal()
    await Promise.resolve()
    expect(bridge.save).not.toHaveBeenCalled()
    pending.resolve(result)
    expect(await applying).toBe(true); expect(await saving).toBe(true)
    const saved = personalLibrary.fits[0]!
    expect(saved.request.implants).toEqual([19540]); expect(saved.request.boosters).toEqual([9950])
    expect(saved.request).not.toHaveProperty('appliedPlan')
    expect(saved.request.skills).toEqual(fittingSkills)
    expect(saved.appliedPlan).toEqual({ plan, source, customized: false })
    const reloaded = store()
    expect(await reloaded.openPersonal(saved)).toBe(true)
    expect(reloaded.input.implants).toEqual([19540]); expect(reloaded.input.boosters).toEqual([9950])
    expect(reloaded.fitting.appliedPlan).toEqual(saved.appliedPlan)
    reloaded.fitting.input.implants = []
    expect(saved.request.implants).toEqual([19540])
  })
  it('commits explicit identity changes even when item arrays match, and restores them through history', async () => {
    const s = store(), source = { created: 0, changed: 0 }, twin = { ...plan, id: 'twin' }
    const selected = structuredClone(plan)
    expect(await s.applyLoadout(selected, { source })).toBe(true)
    selected.name = 'Renamed outside the fit'
    expect(await s.applyLoadout(twin, { source })).toBe(true)
    expect(s.fitting.appliedPlan?.plan.id).toBe(twin.id)
    s.undo()
    expect(s.fitting.appliedPlan).toEqual({ plan, source, customized: false })
    s.redo()
    expect(s.fitting.appliedPlan).toEqual({ plan: twin, source, customized: false })
    expect(s.engineClient.evaluateFit).toHaveBeenNthCalledWith(2, s.input)
  })
})
