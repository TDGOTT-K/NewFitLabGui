import { copyProfile, validProfile, type CharacterStorage, type GuiCharacter } from './model'
import type { DraftStorage } from '../workbench/drafts'

// New GUI sessionStorage only; never read/migrate the old application's draft key.
export const CHARACTER_DRAFT_KEY = 'newfitlab.gui.character-session-draft.v1'
export interface CharacterSessionDraft {
  version: 1
  selectedId: string
  draft: GuiCharacter
  /** null owns a new identity; otherwise the exact saved record being edited. */
  original: GuiCharacter | null
}
type ReadResult = { status: 'ok'; value: CharacterSessionDraft } | { status: 'empty' | 'corrupt' | 'unavailable' | 'stale' }
type WriteResult = { ok: true } | { ok: false; reason: 'invalid' | 'corrupt' | 'unavailable' | 'write-failed' }
const exact = (value: unknown, keys: string[]): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
const text = (value: unknown): value is string => typeof value === 'string' && !!value.trim() && value.length <= 80
const customId = (value: unknown): value is string => text(value) && !['none', 'all5'].includes(value)
function character(value: unknown): value is GuiCharacter {
  return exact(value, ['id', 'name', 'folder', 'profile']) && customId(value.id) && text(value.name) &&
    typeof value.folder === 'string' && value.folder.length <= 80 &&
    exact(value.profile, ['defaultLevel', 'levels']) && validProfile(value.profile)
}
function valid(value: unknown): value is CharacterSessionDraft {
  return exact(value, ['version', 'selectedId', 'draft', 'original']) && value.version === 1 && text(value.selectedId) &&
    character(value.draft) && (value.original === null || character(value.original)) &&
    (value.original === null || value.original.id === value.draft.id && value.selectedId === value.draft.id &&
      value.original.name === value.draft.name && value.original.folder === value.draft.folder)
}
const copyCharacter = (value: GuiCharacter): GuiCharacter => ({
  id: value.id, name: value.name, folder: value.folder, profile: copyProfile(value.profile),
})
function copy(value: CharacterSessionDraft): CharacterSessionDraft {
  return { version: 1, selectedId: value.selectedId, draft: copyCharacter(value.draft),
    original: value.original === null ? null : copyCharacter(value.original) }
}
function same(a: GuiCharacter, b: GuiCharacter): boolean {
  return a.id === b.id && a.name === b.name && a.folder === b.folder && a.profile.defaultLevel === b.profile.defaultLevel &&
    Object.keys(a.profile.levels).length === Object.keys(b.profile.levels).length &&
    Object.entries(a.profile.levels).every(([id, level]) => b.profile.levels[Number(id)] === level)
}
function owned(value: CharacterSessionDraft, library: CharacterStorage): boolean {
  if (!['none', 'all5'].includes(value.selectedId) && !library.characters.some(c => c.id === value.selectedId)) return false
  if (value.draft.folder !== '' && !library.folders.some(f => f.id === value.draft.folder)) return false
  const saved = library.characters.find(c => c.id === value.draft.id)
  return value.original === null ? !saved : !!saved && same(saved, value.original)
}
function read(storage: DraftStorage): ReadResult {
  let raw: string | null
  try { raw = storage.getItem(CHARACTER_DRAFT_KEY) }
  catch { return { status: 'unavailable' } }
  if (raw === null) return { status: 'empty' }
  try {
    const value: unknown = JSON.parse(raw)
    // Retirement is a tombstone write, not removeItem or filesystem cleanup.
    if (value === null) return { status: 'empty' }
    return valid(value) ? { status: 'ok', value: copy(value) } : { status: 'corrupt' }
  } catch { return { status: 'corrupt' } }
}
export function readCharacterDraft(storage: DraftStorage, library: CharacterStorage): ReadResult {
  const result = read(storage)
  if (result.status !== 'ok') return result
  if (!owned(result.value, library)) return { status: 'stale' }
  return result
}
/** Only the document that read the current bytes may replace or retire them. */
export function connectCharacterDraft(storage: DraftStorage, library: CharacterStorage) {
  let expected: string | null
  const restored = readCharacterDraft({
    getItem: key => expected = storage.getItem(key),
    setItem: () => { throw new Error('Read only') },
  }, library)
  function check(key: string) {
    const actual = storage.getItem(key)
    if (actual !== expected) throw new Error('Character session owner changed')
    return actual
  }
  const owner: DraftStorage | null = restored.status === 'ok' || restored.status === 'empty' ? {
    getItem: check,
    setItem(key, raw) {
      check(key)
      storage.setItem(key, raw)
      expected = raw
    },
  } : null
  if (owner && restored.status === 'ok' && restored.value.original && same(restored.value.original, restored.value.draft)) {
    // A reverted record still owns bytes. Retire it before leaving the editor
    // clean, since later roster changes could otherwise make it stale.
    if (clearCharacterDraft(owner).ok) return { restored: { status: 'empty' } as const, owner, retirementFailed: false }
    // Keep the editor and its guard active so the user can retry retirement.
    return { restored, owner, retirementFailed: true }
  }
  return { restored, owner, retirementFailed: false }
}
export function writeCharacterDraft(storage: DraftStorage, library: CharacterStorage, value: CharacterSessionDraft): WriteResult {
  try {
    if (!valid(value) || !owned(value, library)) return { ok: false, reason: 'invalid' }
    const previous = read(storage)
    if (previous.status === 'corrupt' || previous.status === 'unavailable') return { ok: false, reason: previous.status }
    storage.setItem(CHARACTER_DRAFT_KEY, JSON.stringify(copy(value)))
    return { ok: true }
  } catch { return { ok: false, reason: 'write-failed' } }
}
export function clearCharacterDraft(storage: DraftStorage): WriteResult {
  const previous = read(storage)
  if (previous.status === 'corrupt' || previous.status === 'unavailable') return { ok: false, reason: previous.status }
  if (previous.status === 'empty') return { ok: true }
  try { storage.setItem(CHARACTER_DRAFT_KEY, 'null'); return { ok: true } }
  catch { return { ok: false, reason: 'write-failed' } }
}
/** Save or confirmed Paste. Session failure never authorizes replacing a live draft. */
export function commitCharacterDraft(storage: DraftStorage, library: CharacterStorage, value: CharacterSessionDraft,
  commit: () => boolean): { status: 'saved' | 'session-failed' } | { status: 'save-failed'; recovered: boolean } {
  if (!valid(value) || !owned(value, library)) return { status: 'session-failed' }
  let previous: string | null = null
  let retired = false
  // Clearing must precede the library commit: a cached older edit could differ
  // from both the current draft and a no-op Save of the original saved values.
  if (!clearCharacterDraft({
    getItem: key => previous = storage.getItem(key),
    setItem(key, raw) {
      storage.setItem(key, raw)
      retired = true
    },
  }).ok) return { status: 'session-failed' }
  try { if (commit()) return { status: 'saved' } } catch { /* Restore recovery below, never claim Save succeeded. */ }
  try {
    if (retired && previous !== null) storage.setItem(CHARACTER_DRAFT_KEY, previous)
    return { status: 'save-failed', recovered: true }
  } catch { return { status: 'save-failed', recovered: false } }
}
