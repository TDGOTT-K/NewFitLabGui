import { describe, expect, it } from 'vitest'
import { NO_SKILLS_NAME } from '../characters/model'
import { NO_SKILLS } from '../engine/types'
import type { CatalogClient } from '../catalog/types'
import { emptyFitting } from '../workbench/fitting'
import { applyPlan, installPlanItem, planVersion, readPlans, validPlan, validPlanPilot, withPlanPilot, writePlans, type LoadoutPlan } from './model'
import { savePlanAsNew } from './save-as-new'

// Synthetic local inputs, not SDE/Host admission, SP or prerequisite evidence.
const plan: LoadoutPlan = { id: 'plan', name: 'Independent', items: [{ typeId: 42, kind: 'implant', slot: 1 }] }
const alpha = () => ({ name: 'Alpha <b>{count} $&</b>', profile: { defaultLevel: 5, levels: { 3300: 3, 3301: 0 } } })

describe('GUI-owned plan calculation input', () => {
  it('clones exact name/default/raw levels/explicit zero without touching its source plan', () => {
    const pilot = alpha(), original = structuredClone(plan), snapshot = structuredClone(pilot)
    const next = withPlanPilot(plan, pilot)
    pilot.name = 'Renamed'; pilot.profile.levels[3300] = 4
    expect(next.pilot).toEqual(snapshot); expect(plan).toEqual(original)
    next.items[0]!.slot = 2; next.pilot!.profile.levels[3301] = 1
    expect(plan).toEqual(original); expect(pilot.profile.levels[3301]).toBe(0)
    expect(validPlan(next)).toBe(true)
  })
  it('deliberately selects untrained without materializing skills or guessing an SP total', () => {
    const next = withPlanPilot(withPlanPilot(plan, alpha()), { name: NO_SKILLS_NAME, profile: NO_SKILLS, untrained: true })
    expect(next.pilot).toEqual({ name: NO_SKILLS_NAME, profile: { defaultLevel: 0, levels: {} }, untrained: true })
    expect(validPlanPilot({ ...next.pilot, profile: { defaultLevel: 0, levels: { 3300: 0 } } })).toBe(false)
    expect(NO_SKILLS).toEqual({ defaultLevel: 0, levels: {} })
  })
  it('keeps existing basic plans valid and preserves raw profile IDs instead of a catalog allowlist', () => {
    expect(validPlan(plan)).toBe(true)
    const next = withPlanPilot(plan, { name: 'Raw local input', profile: { defaultLevel: 0, levels: { 9007199254740991: 0 } } })
    expect(next.pilot!.profile.levels).toEqual({ 9007199254740991: 0 })
  })
  for (const bad of [null, {}, { name: ' ', profile: NO_SKILLS }, { name: 'x'.repeat(81), profile: NO_SKILLS },
    { ...alpha(), skills: [] }, { ...alpha(), profile: { ...alpha().profile, sp: 10 } },
    { ...alpha(), profile: { defaultLevel: 6, levels: {} } }, { ...alpha(), profile: { defaultLevel: 0, levels: { 3300: 6 } } },
    { ...alpha(), profile: { defaultLevel: 0, levels: { '03300': 3 } } },
    { ...alpha(), profile: { defaultLevel: 0, levels: { 3300: null } } }]) {
    it(`rejects malformed or unsupported calculation input: ${JSON.stringify(bad)}`, () => {
      expect(validPlanPilot(bad)).toBe(false)
      expect(validPlan({ ...plan, pilot: bad })).toBe(false)
      expect(() => withPlanPilot(plan, bad as ReturnType<typeof alpha>)).toThrow()
    })
  }
  it('does not admit advanced item fields or an old speculative pilot DTO', () => {
    const next = withPlanPilot(plan, alpha())
    expect(validPlan({ ...next, items: [{ ...plan.items[0], enabledSideEffects: [] }] })).toBe(false)
    expect(validPlan({ ...next, pilot: { name: 'Old snapshot', skills: [{ typeId: 3300, level: 3 }] } })).toBe(false)
  })
  it('retains snapshot through item edits and applies only IDs, not its calculation skills', async () => {
    const source = withPlanPilot(plan, alpha()), snapshot = structuredClone(source)
    const client = { loadout: async () => ({ status: 'available', value: { kind: 'implant', slot: 1 } }) } as unknown as CatalogClient
    const edited = await installPlanItem(source, client, 43)
    expect(edited.pilot).toEqual(source.pilot)
    const fit = emptyFitting(587); fit.input.skills = { defaultLevel: 0, levels: { 3300: 1, 3301: 0 } }
    const before = structuredClone(fit), applied = await applyPlan(fit, edited, client)
    expect(applied.input.skills).toEqual(before.input.skills)
    expect(applied.input.implants).toEqual([43]); expect(fit).toEqual(before); expect(source).toEqual(snapshot)
  })
  it('round-trips the exact snapshot only on explicit revision-checked Save, with independent copies', () => {
    const saved = withPlanPilot(plan, alpha()), other = { ...plan, id: 'other' }
    let raw = JSON.stringify({ version: 1, revision: 4, plans: [other] })
    const storage = { getItem: () => raw, setItem: (_key: string, value: string) => { raw = value } }
    const read = readPlans(storage)
    if (read.status !== 'ok') throw Error('fixture')
    expect(writePlans(storage, read.data, [...read.data.plans, saved])).toMatchObject({ ok: true })
    const loaded = readPlans(storage)
    if (loaded.status !== 'ok') throw Error('fixture')
    expect(loaded.data.plans).toEqual([other, saved])
    saved.pilot!.profile.levels[3300] = 1
    expect(loaded.data.plans[1]!.pilot!.profile.levels[3300]).toBe(3)
    const before = raw
    expect(writePlans(storage, read.data, [saved])).toEqual({ ok: false, reason: 'conflict' })
    expect(raw).toBe(before)
  })
  it('preserves unsupported snapshot bytes instead of normalizing or dropping them', () => {
    const raw = JSON.stringify({ version: 1, revision: 0, plans: [{ ...plan, pilot: { ...alpha(), effects: [] } }] })
    let writes = 0
    const storage = { getItem: () => raw, setItem: () => { writes++ } }
    expect(readPlans(storage)).toEqual({ status: 'corrupt' })
    expect(writePlans(storage, { version: 1, revision: 0, plans: [] }, [plan])).toEqual({ ok: false, reason: 'corrupt' })
    expect(writes).toBe(0); expect(storage.getItem()).toBe(raw)
  })
  it('versions a saved pilot-only change and preserves the snapshot in an independent Save As New', () => {
    const initial = { version: 1 as const, revision: 2, plans: [plan] }
    let raw = JSON.stringify(initial)
    const storage = { getItem: () => raw, setItem: (_key: string, value: string) => { raw = value } }
    const draft = withPlanPilot(plan, alpha())
    const saved = writePlans(storage, initial, [draft])
    if (!saved.ok) throw Error('synthetic save failed')
    expect(planVersion(saved.data, plan.id)).toEqual({ created: 0, changed: 3 })
    const copy = savePlanAsNew(storage, saved.data, draft, [], 'copy')
    if (!copy.ok) throw Error('synthetic copy failed')
    expect(copy.plan.pilot).toEqual(draft.pilot)
    copy.plan.pilot!.profile.levels[3301] = 3
    expect(copy.data.plans.map(row => row.pilot?.profile.levels[3301])).toEqual([0, 0])
    expect(draft.pilot!.profile.levels[3301]).toBe(0)
  })
})
