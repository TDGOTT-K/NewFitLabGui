import type { SkillEntry } from './adapter'

/** Navigation follows the old Chinese-canonical order, not the selected display locale.
 * Host names/IDs stay raw; mapless clients retain their existing canonical-name fallback. */
export function compareSkillNames(a: SkillEntry, b: SkillEntry): number {
  return (a.names?.zh ?? a.name).localeCompare(b.names?.zh ?? b.name, 'zh-CN')
}
