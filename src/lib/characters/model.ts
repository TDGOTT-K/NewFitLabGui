import type { SkillProfile } from '../engine/types'
import type { DraftStorage } from '../workbench/drafts'

export interface GuiCharacter { id: string; name: string; profile: SkillProfile; folder: string }
export interface CharacterFolder { id: string; name: string }
export interface CharacterStorage { characters: GuiCharacter[]; folders: CharacterFolder[] }
export const CHARACTER_KEY = 'newfitlab.gui.characters.v1'
// Frozen model/clipboard identities, never localized presentation copy.
export const ALL_FIVE_NAME = '全技能 V · 模拟角色'
export const NO_SKILLS_NAME = '无技能 · 基础对照'
export const DEFAULT_FOLDER_NAME = '默认'
export const COPY_SUFFIX = ' · 副本'
const empty = (): CharacterStorage => ({ characters: [], folders: [] })
export const copyProfile = (profile: SkillProfile): SkillProfile => ({ defaultLevel: profile.defaultLevel, levels: { ...profile.levels } })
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
  return Array.isArray(s.folders) && s.folders.length <= 100 && s.folders.every(f => f && name(f.id, 80) && f.id !== 'default' && name(f.name, 40)) &&
    new Set(s.folders.map(f => f.id)).size === s.folders.length && Array.isArray(s.characters) && s.characters.length <= 500 &&
    s.characters.every(c => c && name(c.id, 80) && !['all5', 'none'].includes(c.id) && name(c.name, 80) && validProfile(c.profile) &&
      (c.folder === '' || s.folders.some(f => f.id === c.folder))) && new Set(s.characters.map(c => c.id)).size === s.characters.length
}
/** Allowlisted GUI data only; no legacy keys, accounts, portraits, tokens or saves. */
function sanitize(s: CharacterStorage): CharacterStorage {
  return { characters: s.characters.map(c => ({ id: c.id, name: c.name.trim(), folder: c.folder, profile: copyProfile(c.profile) })),
    folders: s.folders.map(f => ({ id: f.id, name: f.name.trim() })) }
}
export function readCharacters(storage: DraftStorage): CharacterStorage {
  try { const value: unknown = JSON.parse(storage.getItem(CHARACTER_KEY) ?? 'null'); return valid(value) ? sanitize(value) : empty() }
  catch { return empty() }
}
export function writeCharacters(storage: DraftStorage, value: CharacterStorage): boolean {
  try { if (!valid(value)) return false; storage.setItem(CHARACTER_KEY, JSON.stringify(sanitize(value))); return true }
  catch { return false }
}
