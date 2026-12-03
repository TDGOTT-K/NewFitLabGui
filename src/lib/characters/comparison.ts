import type { SkillProfile } from '../engine/types'
import type { CharacterSkillClient } from './adapter'
import { copyProfile, validProfile } from './model'

const levels = [1, 2, 3, 4] as const
export type ComparisonLevel = (typeof levels)[number]
export const comparisonLevelLabel = { 1: 'I', 2: 'II', 3: 'III', 4: 'IV' } as const

type Outcome = { status: 'cancelled' | 'stale' | 'dirty' | 'unavailable' | 'created' }
  | { status: 'write-failed'; count: number }

export async function createComparisonCharacters(action: {
  confirm: () => Promise<boolean>
  owns: () => boolean
  dirty: () => boolean
  adjustPreset: CharacterSkillClient['adjustPreset']
  append: (level: ComparisonLevel, profile: SkillProfile) => boolean
}): Promise<Outcome> {
  if (!await action.confirm()) return { status: 'cancelled' }
  if (!action.owns()) return { status: 'stale' }
  if (action.dirty()) return { status: 'dirty' }
  if (!action.adjustPreset) return { status: 'unavailable' }

  // A complete receipt is scoped to the published roots in this request, not
  // to account training or SP. Never substitute raw defaults or partial receipts.
  const candidates: { level: ComparisonLevel; profile: SkillProfile }[] = []
  for (const level of levels) {
    try {
      const result = await action.adjustPreset(level)
      if (!action.owns()) return { status: 'stale' }
      const receipt = result.status === 'available' ? result.value.adjustment : undefined
      if (!receipt?.complete || !receipt.evaluatedTypeIds.length || receipt.unavailable.length ||
        !validProfile(receipt.profile) || receipt.profile.defaultLevel !== level) return { status: 'unavailable' }
      candidates.push({ level, profile: copyProfile(receipt.profile) })
    } catch {
      return { status: action.owns() ? 'unavailable' : 'stale' }
    }
  }

  // One acknowledged write per character. A storage failure does not roll
  // back earlier writes or allow later ones to overwrite the library.
  let count = 0
  for (const { level, profile } of candidates) {
    if (!action.owns()) return { status: 'stale' }
    if (!action.append(level, profile)) return { status: 'write-failed', count }
    count++
  }
  return { status: 'created' }
}
