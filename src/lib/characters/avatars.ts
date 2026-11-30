import type { Message } from '../i18n/keyed/messages'
import type { DraftStorage } from '../workbench/drafts'
import { isAvatarPng, type CustomAvatar } from './avatar-image'

// Built-in public glyphs from pilot-portrait.js; never image URLs or personal data.
export const BUILTIN_AVATARS = [
  ...(['0', 'I', 'II', 'III', 'IV', 'V'] as const).map((level, index) => ({
    id: `level-${index}` as `level-${0 | 1 | 2 | 3 | 4 | 5}`,
    label: { key: 'avatars.level', params: { level } } satisfies Message, path: '',
  })),
  { id: 'combat', label: { key: 'avatars.combat', params: {} } satisfies Message, path: 'M7 25 25 7m-4 0h4v4M10 20l6 6M7 23l6 6M8 8l20 20M8 8v5m0-5h5' },
  { id: 'shield', label: { key: 'avatars.shield', params: {} } satisfies Message, path: 'M18 4 30 9v9c0 8-12 14-12 14S6 26 6 18V9ZM18 10v15M12 17h12' },
  { id: 'repair', label: { key: 'avatars.repair', params: {} } satisfies Message, path: 'M13 6h10v7h7v10h-7v7H13v-7H6V13h7Z' },
  { id: 'explore', label: { key: 'avatars.explore', params: {} } satisfies Message, path: 'M18 4 31 18 18 32 5 18ZM22 12l-3 9-6 3 3-9Z' },
  { id: 'mining', label: { key: 'avatars.mining', params: {} } satisfies Message, path: 'M6 11c8-7 16-7 24 0M18 8v22M12 29h12M6 11l-2 5m26-5 2 5' },
  { id: 'industry', label: { key: 'avatars.industry', params: {} } satisfies Message, path: 'M5 30V16l9-5v7l9-5v7h8v10ZM7 16V6h5v8M10 25h3m5 0h3m5 0h3' },
  { id: 'trade', label: { key: 'avatars.trade', params: {} } satisfies Message, path: 'M6 12h23l-6-6M30 24H7l6 6M8 7v10m20 2v10' },
  { id: 'haul', label: { key: 'avatars.haul', params: {} } satisfies Message, path: 'M5 11h26v20H5ZM5 11l7-6h12l7 6M18 11v20M12 5l6 6 6-6' },
  { id: 'command', label: { key: 'avatars.command', params: {} } satisfies Message, path: 'M5 10l7 6 6-10 6 10 7-6-4 17H9ZM10 31h16' },
  { id: 'science', label: { key: 'avatars.science', params: {} } satisfies Message, path: 'M13 4h10M15 4v10L6 28q-1 4 4 4h16q5 0 4-4l-9-14V4M11 22h14M15 27h1m5-2h1' },
] as const satisfies readonly { id: string; label: Message; path: string }[]

export type AvatarId = typeof BUILTIN_AVATARS[number]['id']
export type Avatar = AvatarId | CustomAvatar
export type AvatarOwner = { kind: 'saved'; id: string } | { kind: 'draft'; name: string }
export interface AvatarPreferences { version: 1; entries: { owner: AvatarOwner; avatar: Avatar }[] }
export type AvatarReadProblem = 'corrupt' | 'unavailable'
export type AvatarReadResult = { status: 'ok' | 'empty'; data: AvatarPreferences } | { status: AvatarReadProblem }
export type AvatarWriteResult = { ok: true; data: AvatarPreferences } |
  { ok: false; reason: AvatarReadProblem | 'invalid' | 'write-failed' }
export const AVATAR_KEY = 'newfitlab.gui.character-avatars.v1'
const LIMIT = 1000
const MAX_PREFERENCES_LENGTH = 4_000_000
const validId = (value: unknown): value is AvatarId => BUILTIN_AVATARS.some(avatar => avatar.id === value)
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const exact = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
function validAvatar(value: unknown): value is Avatar {
  return validId(value) || (record(value) && exact(value, ['kind', 'png']) && value.kind === 'custom' && isAvatarPng(value.png))
}
function validOwner(value: unknown): value is AvatarOwner {
  if (!record(value)) return false
  const field = value.kind === 'saved' ? 'id' : value.kind === 'draft' ? 'name' : null
  return field !== null && exact(value, ['kind', field]) && typeof value[field] === 'string' &&
    !!value[field].trim() && value[field].length <= 80
}

export function sameAvatarOwner(a: AvatarOwner, b: AvatarOwner): boolean {
  return a.kind === 'saved' ? b.kind === 'saved' && a.id === b.id : b.kind === 'draft' && a.name === b.name
}
function valid(value: unknown): value is AvatarPreferences {
  if (!record(value) || !exact(value, ['version', 'entries']) || value.version !== 1 ||
    !Array.isArray(value.entries) || value.entries.length > LIMIT) return false
  const owners = new Set<string>()
  return value.entries.every(entry => {
    if (!record(entry) || !exact(entry, ['owner', 'avatar']) || !validOwner(entry.owner) || !validAvatar(entry.avatar)) return false
    const key = JSON.stringify(entry.owner.kind === 'saved' ? ['saved', entry.owner.id] : ['draft', entry.owner.name])
    if (owners.has(key)) return false
    owners.add(key)
    return true
  })
}
export function avatarFor(data: AvatarPreferences, owner: AvatarOwner): Avatar | undefined {
  return data.entries.find(entry => sameAvatarOwner(entry.owner, owner))?.avatar
}
/** Only this new GUI key is ever consulted. Bad existing bytes are never replaced. */
export function readAvatarPreferences(storage: DraftStorage): AvatarReadResult {
  let raw: string | null
  try { raw = storage.getItem(AVATAR_KEY) } catch { return { status: 'unavailable' } }
  if (raw === null) return { status: 'empty', data: { version: 1, entries: [] } }
  if (raw.length > MAX_PREFERENCES_LENGTH) return { status: 'corrupt' }
  try {
    const parsed: unknown = JSON.parse(raw)
    return valid(parsed) ? { status: 'ok', data: parsed } : { status: 'corrupt' }
  } catch { return { status: 'corrupt' } }
}
/** Set or clear one owner after a fresh guarded read. Null is intent, not a stored value. */
export function writeAvatarPreference(storage: DraftStorage, owner: AvatarOwner, avatar: Avatar | null): AvatarWriteResult {
  if (!validOwner(owner) || (avatar !== null && !validAvatar(avatar))) return { ok: false, reason: 'invalid' }
  const loaded = readAvatarPreferences(storage)
  if (!('data' in loaded)) return { ok: false, reason: loaded.status }
  const data = loaded.data
  const index = data.entries.findIndex(entry => sameAvatarOwner(entry.owner, owner))
  if (avatar === null) {
    if (index < 0) return { ok: true, data }
    data.entries.splice(index, 1)
  } else {
    const entry = { owner: { ...owner }, avatar: typeof avatar === 'string' ? avatar : { ...avatar } }
    if (index >= 0) data.entries[index] = entry
    else {
      if (data.entries.length === LIMIT) return { ok: false, reason: 'invalid' }
      data.entries.push(entry)
    }
  }
  return storePreferences(storage, data)
}
function storePreferences(storage: DraftStorage, data: AvatarPreferences): AvatarWriteResult {
  try {
    const bytes = JSON.stringify(data)
    if (bytes.length > MAX_PREFERENCES_LENGTH) return { ok: false, reason: 'write-failed' }
    storage.setItem(AVATAR_KEY, bytes)
    return { ok: true, data }
  } catch { return { ok: false, reason: 'write-failed' } }
}

/** After an acknowledged character Save, move one draft choice to its stable saved ID. */
export function moveDraftAvatarPreference(storage: DraftStorage, name: string, id: string): AvatarWriteResult {
  const from: AvatarOwner = { kind: 'draft', name }
  const to: AvatarOwner = { kind: 'saved', id }
  if (!validOwner(from) || !validOwner(to)) return { ok: false, reason: 'invalid' }
  const loaded = readAvatarPreferences(storage)
  if (!('data' in loaded)) return { ok: false, reason: loaded.status }
  const data = loaded.data
  const draft = data.entries.find(entry => sameAvatarOwner(entry.owner, from))
  if (!draft) return { ok: true, data }
  if (data.entries.some(entry => sameAvatarOwner(entry.owner, to))) return { ok: false, reason: 'invalid' }
  draft.owner = to
  // One preference write, without duplicating the PNG or losing the draft if the write is denied.
  return storePreferences(storage, data)
}
