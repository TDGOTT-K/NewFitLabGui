import type { SkillProfile } from '../engine/types'
import type { DraftStorage } from '../workbench/drafts'

export interface GuiCharacter { id: string; name: string; profile: SkillProfile; folder: string }
export interface CharacterFolder { id: string; name: string; open?: boolean }
export interface CharacterStorage { characters: GuiCharacter[]; folders: CharacterFolder[] }
export type CharacterReadProblem = 'corrupt' | 'unavailable'
export type CharacterReadResult = { status: 'empty' | 'ok'; data: CharacterStorage } | { status: CharacterReadProblem }
export type CharacterWriteResult = { ok: true } | { ok: false; reason: CharacterReadProblem | 'invalid' | 'write-failed' }
export const CHARACTER_KEY = 'newfitlab.gui.characters.v1'
// Frozen model/clipboard identities, never localized presentation copy.
export const ALL_FIVE_NAME = '全技能 V · 模拟角色'
export const NO_SKILLS_NAME = '无技能 · 基础对照'
export const DEFAULT_FOLDER_NAME = '默认'
export const COPY_SUFFIX = ' · 副本'
const empty = (): CharacterStorage => ({ characters: [], folders: [] })
export const copyProfile = (profile: SkillProfile): SkillProfile => ({ defaultLevel: profile.defaultLevel, levels: { ...profile.levels } })
/** A new independent draft; Copy owns its source, New starts with no skills. */
export function createCharacterDraft(id: string, name: string, selected: GuiCharacter, copy?: GuiCharacter, destination?: string): GuiCharacter {
  const source = copy ?? selected
  // The built-in default folder is presentation-only, not a writable destination.
  return { id, name, folder: destination ?? (['all5', 'none'].includes(source.id) ? '' : source.folder),
    profile: copyProfile(copy?.profile ?? { defaultLevel: 0, levels: {} }) }
}
/** The stored array is the roster order. Limit this operation to saved same-folder rows. */
export function reorderCharacters(data: CharacterStorage, id: string, targetId: string, after: boolean): CharacterStorage | null {
  const source = data.characters.find(c => c.id === id), target = data.characters.find(c => c.id === targetId)
  if (!source || !target || id === targetId || source.folder !== target.folder) return null
  const characters = data.characters.filter(c => c.id !== id)
  characters.splice(characters.findIndex(c => c.id === targetId) + (after ? 1 : 0), 0, source)
  if (characters.every((c, i) => c.id === data.characters[i]!.id)) return null
  return { ...data, characters }
}
export function validProfile(value: unknown): value is SkillProfile {
  if (!value || typeof value !== 'object') return false
  const p = value as SkillProfile
  return Number.isInteger(p.defaultLevel) && p.defaultLevel >= 0 && p.defaultLevel <= 5 &&
    !!p.levels && typeof p.levels === 'object' && !Array.isArray(p.levels) && Object.keys(p.levels).length <= 2000 &&
    Object.entries(p.levels).every(([id, level]) => /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id)) && Number.isInteger(level) && level >= 0 && level <= 5)
}
function valid(value: unknown): value is CharacterStorage {
  if (!value || typeof value !== 'object') return false
  const s = value as CharacterStorage
  const name = (v: unknown, max: number): v is string => typeof v === 'string' && !!v.trim() && v.length <= max
  return Array.isArray(s.folders) && s.folders.length <= 100 && s.folders.every(f => f && name(f.id, 80) && f.id !== 'default' && name(f.name, 40) && (f.open === undefined || typeof f.open === 'boolean')) &&
    new Set(s.folders.map(f => f.id)).size === s.folders.length && Array.isArray(s.characters) && s.characters.length <= 500 &&
    s.characters.every(c => c && name(c.id, 80) && !['all5', 'none'].includes(c.id) && name(c.name, 80) && validProfile(c.profile) &&
      (c.folder === '' || s.folders.some(f => f.id === c.folder))) && new Set(s.characters.map(c => c.id)).size === s.characters.length
}
/** Allowlisted GUI data only; no legacy keys, accounts, portraits, tokens or saves. */
function sanitize(s: CharacterStorage): CharacterStorage {
  return { characters: s.characters.map(c => ({ id: c.id, name: c.name.trim(), folder: c.folder, profile: copyProfile(c.profile) })),
    folders: s.folders.map(f => ({ id: f.id, name: f.name.trim(), ...(f.open === undefined ? {} : { open: f.open }) })) }
}
export function readCharacters(storage: DraftStorage): CharacterReadResult {
  let raw: string | null
  try { raw = storage.getItem(CHARACTER_KEY) }
  catch { return { status: 'unavailable' } }
  // Only a missing key is a new library. Even an empty string is existing data.
  if (raw === null) return { status: 'empty', data: empty() }
  try {
    const value: unknown = JSON.parse(raw)
    return valid(value) ? { status: 'ok', data: sanitize(value) } : { status: 'corrupt' }
  } catch { return { status: 'corrupt' } }
}
export function writeCharacters(storage: DraftStorage, value: CharacterStorage): CharacterWriteResult {
  try {
    if (!valid(value)) return { ok: false, reason: 'invalid' }
    const serialized = JSON.stringify(sanitize(value))
    // Match the fit library's read-before-mutate rule: never overwrite unreadable
    // data, including corruption introduced after the initial page load.
    const current = readCharacters(storage)
    if (current.status === 'corrupt' || current.status === 'unavailable') return { ok: false, reason: current.status }
    storage.setItem(CHARACTER_KEY, serialized)
    return { ok: true }
  } catch { return { ok: false, reason: 'write-failed' } }
}
