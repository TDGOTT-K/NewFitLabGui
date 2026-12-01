import { describe, expect, it, vi } from 'vitest'
import type { CatalogClient } from '../catalog/types'
import { emptyFitting, engineInput } from '../workbench/fitting'
import { appliedPlanStatus, applyPlan, installPlanItem, LOADOUT_KEY, planFromInput, planVersion, readPlans, validPlan, writePlans, type LoadoutPlan } from './model'
import { encodePlanClipboard } from './clipboard'
import { copyPlan } from './copy'

const plan: LoadoutPlan = { id: 'synthetic-plan', name: 'Opaque <b>{count} $&</b>', items: [
  { typeId: 19540, kind: 'implant', slot: 1 }, { typeId: 9950, kind: 'booster', slot: 1 },
] }
const client = { loadout: vi.fn(async (id: number) => ({ status: 'available', value: { kind: id === 9950 ? 'booster' : 'implant', slot: 1 } })) } as unknown as CatalogClient
describe('basic ID-array loadout plans', () => {
  it('retains both kinds sharing a slot, replaces only the declared kind/slot and clones input', async () => {
    expect(validPlan(plan)).toBe(true)
    const copy = structuredClone(plan)
    const next = await installPlanItem(plan, client, 42)
    expect(plan).toEqual(copy)
    expect(next.items).toEqual([plan.items[1], { typeId: 42, kind: 'implant', slot: 1 }])
    next.items[0]!.slot = 3
    expect(plan).toEqual(copy)
    const current = emptyFitting(587)
    current.input.skills = { defaultLevel: 5, levels: { 3300: 0 } }
    current.input.modules.push({ typeId: 2889, rack: 'high', index: 0, state: 'online' })
    current.cargo.push({ typeId: 34, count: 10 })
    const applied = await applyPlan(current, plan, client)
    expect(engineInput(applied)).toEqual({ ...engineInput(current), implants: [19540], boosters: [9950] })
    expect(current.input.implants).toEqual([])
    const loaded = await planFromInput(engineInput(applied), client, plan.name)
    expect(loaded.items).toEqual(plan.items)
    expect(loaded.name).toBe(plan.name)
    loaded.items[0]!.typeId = 99
    expect(applied.input.implants).toEqual([19540])
  })
  it.each([
    { ...plan, name: ' ' }, { ...plan, name: 'x'.repeat(81) }, { ...plan, effects: [] },
    { ...plan, items: [{ ...plan.items[0], slot: 0 }] }, { ...plan, items: [{ ...plan.items[0], slot: 1.5 }] },
    { ...plan, items: [{ ...plan.items[0], typeId: -1 }] }, { ...plan, items: [{ ...plan.items[0], enabledSideEffects: [] }] },
    { ...plan, items: [{ ...plan.items[0], enabledSideEffects: [2737] }] },
    { ...plan, items: [{ ...plan.items[1], enabledSideEffects: [2737, 2737] }] },
    { ...plan, items: [{ ...plan.items[1], enabledSideEffects: [2749, 2737] }] },
    { ...plan, items: [{ ...plan.items[1], enabledSideEffects: [0] }] },
    { ...plan, items: [{ ...plan.items[1], enabledSideEffects: Array(1) }] },
    { ...plan, items: [plan.items[0], plan.items[0]] }, { ...plan, items: [{ ...plan.items[0], kind: 'other' }] },
    { ...plan, items: [plan.items[0], { ...plan.items[0], slot: 2 }] },
  ])('rejects malformed/duplicate/unsupported fields without projection: %j', async bad => {
    expect(validPlan(bad)).toBe(false)
    await expect(applyPlan(emptyFitting(587), bad as LoadoutPlan, client)).rejects.toMatchObject({ diagnostic: { key: 'loadouts.invalid' } })
  })
  it('rejects changed slots, wrong kinds, absent capabilities and immutable imports', async () => {
    const current = emptyFitting(587)
    await expect(applyPlan(current, { ...plan, items: [{ ...plan.items[0]!, slot: 2 }] }, client)).rejects.toThrow()
    await expect(applyPlan(current, plan, {} as CatalogClient)).rejects.toThrow()
    await expect(planFromInput({ ...engineInput(current), boosters: [19540] }, client, 'x')).rejects.toThrow()
    await expect(planFromInput({ ...engineInput(current), implants: [19540, 42] }, client, 'x')).rejects.toThrow()
    const imported = { ...current, share: {} } as typeof current
    await expect(applyPlan(imported, plan, client)).rejects.toThrow()
  })
  it('checks an expected drop slot before making or acknowledging a change', async () => {
    const original = structuredClone(plan)
    const implant = { kind: 'implant', slot: 1 } as const
    await expect(installPlanItem(plan, client, 9950, implant)).rejects.toThrow()
    await expect(installPlanItem(plan, client, 19540, { ...implant, slot: 2 })).rejects.toThrow()
    await expect(installPlanItem(plan, {} as CatalogClient, 19540, implant)).rejects.toThrow()
    expect(await installPlanItem(plan, client, 19540, implant)).toBe(plan)
    const replacement = await installPlanItem(plan, client, 42, implant)
    expect(replacement.items).toContainEqual({ ...implant, typeId: 42 })
    expect(plan).toEqual(original)
  })
})

describe('independent GUI loadout library', () => {
  function storage(raw: string | null = null) {
    return { getItem: vi.fn((_key: string) => raw), setItem: vi.fn((_key: string, value: string) => { raw = value }) }
  }
  it('round-trips and copies selected effects, preserving the basic fitting and clipboard boundaries', async () => {
    const selected: LoadoutPlan = { ...plan, items: [plan.items[0]!, { ...plan.items[1]!, enabledSideEffects: [2737, 2749] }] }
    const initial = { version: 1 as const, revision: 1, plans: [plan] }
    const s = storage(JSON.stringify(initial))
    const current = emptyFitting(587)
    const before = structuredClone(current)
    await expect(applyPlan(current, selected, client)).rejects.toMatchObject({
      diagnostic: { key: 'loadouts.effectsFittingUnsupported' },
    })
    expect(current).toEqual(before)
    expect(encodePlanClipboard(selected)).toBeNull()
    expect(await installPlanItem(selected, client, 9950)).toEqual(selected)
    const written = writePlans(s, initial, [selected])
    expect(written).toMatchObject({ ok: true, data: { revision: 2, plans: [selected],
      versions: { [plan.id]: { created: 0, changed: 2 } } } })
    const reread = readPlans(s)
    expect(reread).toMatchObject({ status: 'ok', data: { plans: [selected] } })
    const copy = copyPlan(selected, [selected], ' · Copy', 'copy')!
    expect(copy.items).toEqual(selected.items)
    copy.items[1]!.enabledSideEffects!.pop()
    expect(selected.items[1]!.enabledSideEffects).toEqual([2737, 2749])
  })
  it('versions saved sources independently and distinguishes updates from replacements and customizations', () => {
    const twin = { ...plan, id: 'same-contents' }
    const legacy = { version: 1 as const, revision: 5, plans: [plan, twin] }
    const s = storage(JSON.stringify(legacy))
    const applied = { plan: structuredClone(plan), source: planVersion(legacy, plan.id), customized: false }
    const write = (base: typeof legacy, plans: LoadoutPlan[]) => {
      const result = writePlans(s, base, plans)
      if (!result.ok) throw new Error(result.reason)
      return result.data
    }
    const status = (data: typeof legacy & { versions?: Record<string, ReturnType<typeof planVersion>> }, row = plan) =>
      appliedPlanStatus(applied, row, planVersion(data, row.id))
    expect(status(legacy)).toBe('current')
    expect(status(legacy, twin)).toBeUndefined()
    const unrelated = write(legacy, [plan, { ...twin, name: 'Renamed twin' }])
    expect(status(unrelated)).toBe('current')
    const renamed = { ...plan, name: 'New saved name' }
    const edited = write(unrelated, [renamed, twin])
    expect(status(edited, renamed)).toBe('updated')
    const version = planVersion(edited, plan.id)
    expect(appliedPlanStatus({ ...applied, customized: true }, renamed, version)).toBe('customized')
    expect(appliedPlanStatus({ plan, customized: true }, renamed, version)).toBeUndefined()
    const reverted = write(edited, [plan, twin])
    expect(status(reverted)).toBe('updated')
    const removed = write(reverted, [twin])
    const replacement = write(removed, [plan, twin])
    expect(status(replacement)).toBeUndefined()
    expect(applied.plan).toEqual(plan)
  })
  it('creates, edits, reopens and deletes only its own allowlisted key', () => {
    const s = storage(), empty = readPlans(s)
    expect(empty.status).toBe('ok')
    if (empty.status !== 'ok') throw new Error('read')
    const saved = writePlans(s, empty.data, [plan])
    expect(saved.ok).toBe(true)
    if (!saved.ok) throw new Error('save')
    expect(readPlans(s)).toEqual({ status: 'ok', data: saved.data })
    const edited = writePlans(s, saved.data, [{ ...plan, items: [] }])
    expect(edited.ok).toBe(true)
    if (!edited.ok) throw new Error('edit')
    expect(writePlans(s, saved.data, [])).toEqual({ ok: false, reason: 'conflict' })
    expect(writePlans(s, edited.data, [])).toMatchObject({ ok: true, data: { plans: [], revision: 3 } })
    expect(s.getItem.mock.calls.every(([key]) => key === LOADOUT_KEY)).toBe(true)
    expect(s.setItem.mock.calls.every(([key]) => key === LOADOUT_KEY)).toBe(true)
  })
  it.each(['', '{', '{}', '{"version":2,"revision":0,"plans":[]}', JSON.stringify({ version: 1, revision: 0, plans: [plan, plan] }),
    JSON.stringify({ version: 1, revision: 0, plans: [plan], secret: 'do-not-drop' })])('blocks corrupt original data: %s', raw => {
    const s = storage(raw)
    expect(readPlans(s)).toEqual({ status: 'corrupt' })
    expect(writePlans(s, { version: 1, revision: 0, plans: [] }, [plan])).toEqual({ ok: false, reason: 'corrupt' })
    expect(s.setItem).not.toHaveBeenCalled()
  })
  it('handles denied reads and failed writes without erasing existing data', () => {
    const s = storage()
    s.getItem.mockImplementation(() => { throw new Error('private path') })
    expect(readPlans(s)).toEqual({ status: 'unavailable' })
    expect(writePlans(s, { version: 1, revision: 0, plans: [] }, [plan])).toEqual({ ok: false, reason: 'unavailable' })
    expect(s.setItem).not.toHaveBeenCalled()
    const failed = storage()
    failed.setItem.mockImplementation(() => { throw new Error('private path') })
    expect(writePlans(failed, { version: 1, revision: 0, plans: [] }, [plan])).toEqual({ ok: false, reason: 'write-failed' })
  })
})
