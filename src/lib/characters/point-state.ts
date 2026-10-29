import type { Message } from '../i18n/keyed/messages'
import type { SkillProfile } from '../engine/types'
import type { CharacterSkillClient } from './adapter'
import { copyProfile } from './model'

/** Presentation state only. The existing client owns completeness and SP semantics. */
export type SkillPointState = { status: 'pending' | 'unavailable' | 'error'; value: null }
  | { status: 'available'; value: number }

export const pendingSkillPoints = (): SkillPointState => ({ status: 'pending', value: null })

export function skillPointNotice(state: SkillPointState): Message | null {
  switch (state.status) {
    case 'pending': return { key: 'characters.pointsPending', params: {} } satisfies Message
    case 'unavailable': return { key: 'characters.pointsUnavailable', params: {} } satisfies Message
    case 'error': return { key: 'characters.pointsFailed', params: {} } satisfies Message
    case 'available': return null
  }
}

/** Cleanup invalidates presentation ownership; it does not claim transport abortion. */
export function startSkillPointRequest(client: Pick<CharacterSkillClient, 'points'>, profile: SkillProfile,
  publish: (state: SkillPointState) => void, typeIds?: number[]): () => void {
  let cancelled = false
  const snapshot = copyProfile(profile), ids = typeIds ? [...typeIds] : undefined
  publish(pendingSkillPoints())
  void (async () => {
    try {
      const result = await client.points(snapshot, ids)
      if (!cancelled) publish(result.status === 'available' && Number.isFinite(result.value) && result.value >= 0
        ? { status: 'available', value: result.value } : { status: 'unavailable', value: null })
    } catch {
      // Never echo arbitrary transport/exception text or infer a runtime cause.
      if (!cancelled) publish({ status: 'error', value: null })
    }
  })()
  return () => { cancelled = true }
}
