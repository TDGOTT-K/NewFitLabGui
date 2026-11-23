import type { GuiCharacter } from './model'
import type { Message } from '../i18n/keyed/messages'

/** Local entries only: a nonzero default cannot be enumerated without a catalog. */
export function pilotSkillSummary(person: Pick<GuiCharacter, 'id' | 'profile'>): Message {
  const count = person.profile.defaultLevel === 0
    ? Object.values(person.profile.levels).filter(level => level > 0).length : null
  if (person.id === 'all5' || person.id === 'none') return count === null
    ? { key: 'characters.builtinUnknown', params: {} }
    : { key: 'characters.builtinSummary', params: { count } }
  return count === null ? { key: 'characters.customUnknown', params: {} }
    : { key: 'characters.customSummary', params: { count } }
}
