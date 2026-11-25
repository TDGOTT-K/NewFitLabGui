import { HostClientError } from './host-contract'
import { assertContract } from './schema'
import type { SkillProfile } from './types'
import type { PlanAnalysis, PlanAnalysisIdentity, PlanAnalysisItem, PlanAnalysisRequest, PlanAnalysisRow, PlanAnalysisVersion, PlanPilotMode } from './plan-analysis-types'

export type { PlanAnalysis, PlanAnalysisRequest } from './plan-analysis-types'

/** Returns null for inputs the Host cannot represent, preserving the saved draft as-is. */
export function makePlanAnalysisRequest(items: readonly PlanAnalysisItem[], pilotMode: PlanPilotMode, profile: SkillProfile,
  schemaVersion: PlanAnalysisVersion = 'pilot-plan-v1'): PlanAnalysisRequest | null {
  const request = { schemaVersion, items: structuredClone([...items]), pilotMode, profile: structuredClone(profile) }
  try {
    assertContract(schemaVersion, 'request', request)
  } catch (error) {
    if (error instanceof HostClientError) return null
    throw error
  }
  if (new Set(items.map(item => `${item.kind}:${item.slot}`)).size !== items.length ||
    new Set(items.map(item => item.typeId)).size !== items.length ||
    Object.keys(profile.levels).some(id => Number(id) > 2147483647)) return null
  return request
}

const tuple = ({ kind, slot, typeId }: PlanAnalysisRow) => [kind, slot, typeId] as const
async function digest(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(value))
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function decodePlanAnalysis(value: unknown, request: PlanAnalysisRequest, identity: PlanAnalysisIdentity): Promise<PlanAnalysis> {
  assertContract(request.schemaVersion, 'response', value)
  const result = value as PlanAnalysis
  const invalid = (): never => { throw new HostClientError('ENGINE_SCHEMA', 'Invalid whole-draft analysis response.') }
  const { status, requestedSlots, admittedSlots, evaluatedSlots } = result.coverage
  const rows = new Set(request.items.map(item => JSON.stringify(tuple(item))))
  if (result.selected !== null || result.pilot.mode !== request.pilotMode ||
    result.engineVersion !== identity.engineVersion || result.dataBuild !== identity.dataBuild ||
    result.dataSourceSha256 !== identity.dataSourceSha256 || requestedSlots !== request.items.length ||
    evaluatedSlots > admittedSlots || admittedSlots > requestedSlots ||
    (status === 'complete' && evaluatedSlots !== requestedSlots) ||
    (status === 'partial' && evaluatedSlots === 0) ||
    (status === 'unavailable' && evaluatedSlots !== 0) ||
    result.prerequisites.some(row => !rows.has(JSON.stringify(tuple(row.item))))) invalid()

  // Bind the response to the captured inputs using the public contract's canonical order.
  const order = { implant: 0, booster: 1 }
  const sorted = [...request.items].sort((a, b) => order[a.kind] - order[b.kind] || a.slot - b.slot)
  const v2 = request.schemaVersion === 'pilot-plan-v2'
  const boosters = sorted.filter(item => item.kind === 'booster')
  if (v2 && (result.boosterEffects?.length !== boosters.length || result.boosterEffects.some((entry, index) => {
    const booster = boosters[index]!
    const selected = new Set(booster.enabledSideEffects)
    return JSON.stringify(tuple(booster)) !== JSON.stringify(tuple(entry.item)) ||
      entry.effects.some((effect, i) => !effect.displayName.trim() ||
        (i > 0 && entry.effects[i - 1]!.effectId >= effect.effectId) ||
        effect.enabled !== selected.delete(effect.effectId)) || selected.size !== 0
  }))) invalid()
  const plan = v2 ? [request.schemaVersion, sorted.map(item => [
    ...tuple(item), [...(item.enabledSideEffects ?? [])].sort((a, b) => a - b),
  ])] : sorted.map(tuple)
  const levels = Object.entries(request.profile.levels).map(([id, level]) => [Number(id), level] as const).sort((a, b) => a[0] - b[0])
  const [planHash, profileHash] = await Promise.all([
    digest(plan), digest([request.pilotMode, request.profile.defaultLevel, levels]),
  ])
  if (result.planHash !== planHash || result.pilot.profileHash !== profileHash) invalid()
  return result
}
