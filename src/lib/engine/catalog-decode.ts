import type { TypeDescription, TypeTraits, TypeEffects, SkillPoints } from './catalog-contract'
import { HostClientError } from './host-contract'
import { assertContract } from './schema'

function decode<T>(version: string, value: unknown): T { assertContract(version, 'response', value); return value as T }
export const decodeTypeDescription = (value: unknown) => decode<TypeDescription>('type-description-v1', value)
export const decodeTypeTraits = (value: unknown) => decode<TypeTraits>('type-traits-v1', value)
export const decodeTypeEffects = (value: unknown) => decode<TypeEffects>('type-effects-v1', value)
export function decodeSkillPoints(value: unknown): SkillPoints {
  const result = decode<SkillPoints>('skill-points-v1', value)
  if (result.complete !== (result.minimumTotal !== null) ||
    result.complete !== result.skills.every(row => row.minimumSkillPoints !== null) ||
    new Set(result.skills.map(row => row.typeId)).size !== result.skills.length) {
    throw new HostClientError('ENGINE_SCHEMA', 'Inconsistent skill-point availability.')
  }
  return result
}
