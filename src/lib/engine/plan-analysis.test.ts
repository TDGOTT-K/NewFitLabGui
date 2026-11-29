import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { HostEngineClient } from './client'
import type { HostBridge } from './host-contract'
import { decodePlanAnalysis, makePlanAnalysisRequest, type PlanAnalysis } from './plan-analysis'

const implant = { kind: 'implant', slot: 2, typeId: 2082 } as const
const booster = { kind: 'booster', slot: 1, typeId: 9950 } as const
const identity = { engineVersion: '0.1.0', dataBuild: 3503375, dataSourceSha256: 'a'.repeat(64) }
const hash = (canonicalJson: string) => createHash('sha256').update(canonicalJson).digest('hex')
const request = () => makePlanAnalysisRequest([booster, implant], 'profile', { defaultLevel: 1, levels: { 3411: 2, 3405: 0 } })!

function partial(): PlanAnalysis {
  return {
    ...identity,
    schemaVersion: 'pilot-plan-v1',
    scope: 'independentPilotPlanStatic',
    planHash: hash('[["implant",2,2082],["booster",1,9950]]'),
    pilot: { mode: 'profile', profileHash: hash('["profile",1,[[3405,0],[3411,2]]]') },
    coverage: { status: 'partial', requestedSlots: 2, admittedSlots: 1, evaluatedSlots: 1 },
    prerequisiteStatus: 'unknown',
    prerequisites: [],
    issues: [{ severity: 'warning', code: 'PLAN_SLOT_MISMATCH', path: 'implant:2', message: 'Synthetic slot mismatch.' }],
    selected: null,
  }
}

describe('plan.analyze whole-draft contract', () => {
  it('copies inputs and preserves explicit level-zero overrides', () => {
    const items = [{ ...implant, slot: Number(implant.slot) }]
    const profile = { defaultLevel: 1, levels: { 3405: 0 } }
    const captured = makePlanAnalysisRequest(items, 'profile', profile)
    items[0]!.slot = 3
    profile.levels[3405] = 5
    expect(captured).toEqual({ schemaVersion: 'pilot-plan-v1', items: [implant], pilotMode: 'profile',
      profile: { defaultLevel: 1, levels: { 3405: 0 } } })
  })

  it('rejects an oversized, duplicate, or invalid input without dropping data', () => {
    const empty = { defaultLevel: 0, levels: {} }
    const tooManyRows = Array.from({ length: 33 }, (_, i) => ({ kind: 'implant' as const, slot: i + 1, typeId: i + 1 }))
    const tooManyLevels = Object.fromEntries(Array.from({ length: 1001 }, (_, i) => [i + 1, 0]))
    expect(makePlanAnalysisRequest(tooManyRows, 'profile', empty)).toBeNull()
    expect(makePlanAnalysisRequest([implant, { ...implant, slot: 3 }], 'profile', empty)).toBeNull()
    expect(makePlanAnalysisRequest([implant, { ...implant, typeId: 2083 }], 'profile', empty)).toBeNull()
    expect(makePlanAnalysisRequest([], 'profile', { ...empty, levels: tooManyLevels })).toBeNull()
    expect(makePlanAnalysisRequest([], 'profile', { ...empty, levels: { 2147483648: 0 } })).toBeNull()
    expect(makePlanAnalysisRequest([], 'untrained', { ...empty, levels: { 3405: 0 } })).toBeNull()
  })

  it('accepts partial coverage with unknown prerequisites and independent canonical input identity', async () => {
    const reply = partial()
    await expect(decodePlanAnalysis(reply, request(), identity)).resolves.toEqual(reply)
  })

  it('keeps complete empty analysis distinct from unavailable coverage', async () => {
    const empty = makePlanAnalysisRequest([], 'untrained', { defaultLevel: 0, levels: {} })!
    const reply = { ...partial(), planHash: hash('[]'), pilot: { mode: 'untrained', profileHash: hash('["untrained",0,[]]') },
      coverage: { status: 'complete', requestedSlots: 0, admittedSlots: 0, evaluatedSlots: 0 }, prerequisiteStatus: 'satisfied',
      issues: [] }
    await expect(decodePlanAnalysis(reply, empty, identity)).resolves.toEqual(reply)
  })

  it('rejects different drafts, pilots, Host identities and impossible coverage', async () => {
    const reply = partial()
    const cases = [
      { ...reply, planHash: hash('[]') },
      { ...reply, pilot: { ...reply.pilot, profileHash: hash('["profile",1,[]]') } },
      { ...reply, dataBuild: 1 },
      { ...reply, coverage: { ...reply.coverage, admittedSlots: 0 } },
      { ...reply, coverage: { ...reply.coverage, status: 'complete' } },
      { ...reply, selected: { item: booster, unavailableReason: null, readings: {} } },
    ]
    for (const candidate of cases) {
      await expect(decodePlanAnalysis(candidate, request(), identity)).rejects.toMatchObject({ code: 'ENGINE_SCHEMA' })
    }
  })

  it('sends the captured whole draft to the Host and checks its identified data source', async () => {
    const analyzePlan = vi.fn(async () => ({ ok: true, result: partial() }))
    const engineInfo = vi.fn(async () => ({ ok: true, result: {
      schemaVersion: 'fit-eval-v1', ...identity, categories: [], unsupported: [],
    } }))
    const client = new HostEngineClient({ engineInfo, analyzePlan } as unknown as HostBridge)
    const original = request()
    const call = client.analyzePlan(original)
    original.profile.levels[3405] = 5
    await expect(call).resolves.toEqual(partial())
    expect(analyzePlan).toHaveBeenCalledWith(request())
    await expect(client.analyzePlan({ ...request(), selected: null } as ReturnType<typeof request>))
      .rejects.toMatchObject({ code: 'ENGINE_SCHEMA' })
    expect(analyzePlan).toHaveBeenCalledTimes(1)
  })

  it('reports analysis unavailable with a legacy bridge', async () => {
    const client = new HostEngineClient({} as HostBridge)
    await expect(client.analyzePlan(request())).rejects.toMatchObject({ code: 'ENGINE_UNAVAILABLE' })
  })

  it('binds v2 effects and their enabled flags to the exact captured booster and plan hash', async () => {
    const input = makePlanAnalysisRequest([{ ...booster, enabledSideEffects: [2749, 2737] }, implant],
      'profile', request().profile, 'pilot-plan-v2')!
    const entry = { item: booster, status: 'available', unavailableReason: null, effects: [
      { effectId: 2737, displayName: 'Shield Capacity Penalty', chanceAttributeId: 1089, enabled: true },
      { effectId: 2739, displayName: 'Turret Optimal Range Penalty', chanceAttributeId: 1092, enabled: false },
      { effectId: 2749, displayName: 'Explosion Velocity Penalty', chanceAttributeId: 1093, enabled: true },
    ] }
    const reply = { ...partial(), schemaVersion: input.schemaVersion, boosterEffects: [entry],
      planHash: hash('["pilot-plan-v2",[["implant",2,2082,[]],["booster",1,9950,[2737,2749]]]]') }
    await expect(decodePlanAnalysis(reply, input, identity)).resolves.toEqual(reply)
    for (const boosterEffects of [
      [], [entry, entry], [{ ...entry, item: { ...booster, slot: 2 } }],
      [{ ...entry, status: 'unavailable', unavailableReason: 'slotNotAdmitted', effects: [] }],
      [{ ...entry, effects: entry.effects.slice(0, 2) }],
      [{ ...entry, effects: entry.effects.map(effect => ({ ...effect, enabled: true })) }],
      [{ ...entry, effects: [...entry.effects].reverse() }],
    ]) await expect(decodePlanAnalysis({ ...reply, boosterEffects }, input, identity))
      .rejects.toMatchObject({ code: 'ENGINE_SCHEMA' })
    const stale = { ...input, items: [booster, implant] }
    await expect(decodePlanAnalysis(reply, stale, identity)).rejects.toMatchObject({ code: 'ENGINE_SCHEMA' })
    expect(makePlanAnalysisRequest([{ ...implant, enabledSideEffects: [2737] }], 'profile', input.profile, 'pilot-plan-v2')).toBeNull()
    expect(makePlanAnalysisRequest([{ ...booster, enabledSideEffects: [2737, 2737] }], 'profile', input.profile, 'pilot-plan-v2')).toBeNull()
  })

  it('decodes known-empty and unavailable v2 metadata as distinct states', async () => {
    const input = makePlanAnalysisRequest([booster, implant], 'profile', request().profile, 'pilot-plan-v2')!
    const reply = { ...partial(), schemaVersion: input.schemaVersion,
      planHash: hash('["pilot-plan-v2",[["implant",2,2082,[]],["booster",1,9950,[]]]]') }
    for (const entry of [
      { item: booster, status: 'available', unavailableReason: null, effects: [] },
      { item: booster, status: 'unavailable', unavailableReason: 'sideEffectMetadataUnavailable', effects: [] },
    ]) await expect(decodePlanAnalysis({ ...reply, boosterEffects: [entry] }, input, identity))
      .resolves.toMatchObject({ boosterEffects: [entry] })
  })
})
