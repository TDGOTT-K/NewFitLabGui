import { HostClientError } from './host-contract'
import { assertContract } from './schema'
import type { SkillProfile } from './types'

export interface SkillAdjustmentRequest {
  schemaVersion: 'skill-prerequisites-v1'
  dataBuild: number
  dataSourceSha256: string
  typeIds: number[]
  profile: SkillProfile
}

export interface SkillAdjustment {
  schemaVersion: SkillAdjustmentRequest['schemaVersion']
  engineVersion: string
  dataBuild: number
  dataSourceSha256: string
  semantics: 'raiseSelectedPrerequisites'
  profile: SkillProfile
  evaluatedTypeIds: number[]
  raisedSkills: { typeId: number; fromLevel: number; toLevel: number; wasExplicit: boolean }[]
  unavailable: { typeId: number; slot: number | null; reason: string }[]
  complete: boolean
}

export function decodeSkillAdjustment(value: unknown, request: SkillAdjustmentRequest, engineVersion: string): SkillAdjustment {
  assertContract(request.schemaVersion, 'response', value)
  const result = value as SkillAdjustment
  const invalid = (): never => { throw new HostClientError('ENGINE_SCHEMA', 'Invalid prerequisite adjustment receipt.') }
  if (result.dataBuild !== request.dataBuild || result.dataSourceSha256 !== request.dataSourceSha256 ||
    result.engineVersion !== engineVersion || result.profile.defaultLevel !== request.profile.defaultLevel) invalid()

  const input = request.profile.levels, output = result.profile.levels
  const evaluated = new Set(result.evaluatedTypeIds)
  const raises = new Map(result.raisedSkills.map(entry => [entry.typeId, entry]))
  if (raises.size !== result.raisedSkills.length ||
    result.unavailable.some(row => !evaluated.has(row.typeId)) ||
    request.typeIds.some(id => (input[id] ?? request.profile.defaultLevel) > 0 && !evaluated.has(id))) invalid()
  for (const id of Object.keys(input)) if (!Object.hasOwn(output, id)) invalid()
  for (const key of Object.keys(output)) {
    const id = Number(key), from = input[id] ?? request.profile.defaultLevel, to = output[id]
    if (!Number.isSafeInteger(id) || id > 2147483647 || to === undefined) return invalid()
    const raise = raises.get(id)
    if (to === from && Object.hasOwn(input, id) && !raise) continue
    if (to <= from || !raise || !evaluated.has(id) || raise.fromLevel !== from ||
      raise.toLevel !== to || raise.wasExplicit !== Object.hasOwn(input, id)) invalid()
    raises.delete(id)
  }
  if (raises.size) invalid()
  return result
}
