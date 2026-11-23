import { HostClientError } from './host-contract'
import { assertContract } from './schema'
import type { SkillProfile } from './types'
import type { PlanAnalysis, PlanAnalysisIdentity, PlanAnalysisRequest, PlanAnalysisRow, PlanPilotMode } from './plan-analysis-types'

const VERSION = 'pilot-plan-v1'
export type { PlanAnalysis, PlanAnalysisRequest } from './plan-analysis-types'

/** Returns null for inputs the Host cannot represent, preserving the saved draft as-is. */
export function makePlanAnalysisRequest(items: readonly PlanAnalysisRow[], pilotMode: PlanPilotMode, profile: SkillProfile): PlanAnalysisRequest | null {
  const request = { schemaVersion: VERSION, items: structuredClone([...items]), pilotMode, profile: structuredClone(profile) } as const
  try {
    assertContract(VERSION, 'request', request)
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
  assertContract(VERSION, 'response', value)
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
  const items = [...request.items].sort((a, b) => order[a.kind] - order[b.kind] || a.slot - b.slot).map(tuple)
  const levels = Object.entries(request.profile.levels).map(([id, level]) => [Number(id), level] as const).sort((a, b) => a[0] - b[0])
  const [planHash, profileHash] = await Promise.all([
    digest(items), digest([request.pilotMode, request.profile.defaultLevel, levels]),
  ])
  if (result.planHash !== planHash || result.pilot.profileHash !== profileHash) invalid()
  return result
}
