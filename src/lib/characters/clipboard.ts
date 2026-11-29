import type { SkillProfile } from '../engine/types'
import { copyProfile, validProfile } from './model'

export type CharacterClipboardResult =
  | { status: 'valid'; name: string; profile: SkillProfile }
  | { status: 'empty' | 'invalid' | 'catalog-unavailable' }

/** Clipboard input only: never reads accounts, persistence or the system clipboard. */
export function decodeCharacterClipboard(text: string, skillIds: ReadonlySet<number> | null): CharacterClipboardResult {
  // Both supported 2000-entry envelopes fit comfortably within this character bound.
  if (text.length > 256_000) return { status: 'invalid' }
  let value: unknown
  try { value = JSON.parse(text) }
  catch { return { status: 'empty' } }
  if (!value || typeof value !== 'object') return { status: 'invalid' }
  const payload = value as Record<string, unknown>
  if (payload.version !== 1 || typeof payload.name !== 'string' || !payload.name.trim() || payload.name.length > 80) return { status: 'invalid' }
  if (payload.format === 'newfitlab-gui-character') {
    return validProfile(payload.profile) ? { status: 'valid', name: payload.name, profile: copyProfile(payload.profile) } : { status: 'invalid' }
  }
  if (payload.format !== 'fitlab-character' || !Array.isArray(payload.skills) || payload.skills.length > 2000) return { status: 'invalid' }
  const levels: Record<number, number> = {}
  for (const entry of payload.skills) {
    if (!entry || typeof entry !== 'object') return { status: 'invalid' }
    const { skillTypeId, level } = entry as Record<string, unknown>
    if (typeof skillTypeId !== 'number' || !Number.isInteger(skillTypeId) || skillTypeId <= 0 || skillTypeId > 2147483647 ||
      typeof level !== 'number' || !Number.isInteger(level) || level < 0 || level > 5 || Object.hasOwn(levels, skillTypeId)) return { status: 'invalid' }
    levels[skillTypeId] = level
  }
  // The old sparse list means unlisted skills are unlearned. This is input
  // translation, not prerequisite expansion, admission, SP or an engine result.
  if (skillIds === null) return { status: 'catalog-unavailable' }
  if (Object.keys(levels).some(id => !skillIds.has(Number(id)))) return { status: 'invalid' }
  return { status: 'valid', name: payload.name, profile: { defaultLevel: 0, levels } }
}
