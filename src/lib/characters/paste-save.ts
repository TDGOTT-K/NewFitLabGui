import type { SkillProfile } from '../engine/types'
import type { DraftStorage } from '../workbench/drafts'
import { COPY_SUFFIX, copyProfile, readCharacters, validProfile, writeCharacters,
  type CharacterStorage, type CharacterWriteResult, type GuiCharacter } from './model'

export interface CharacterPasteCandidate {
  original: string | null
  data: CharacterStorage
  character: GuiCharacter
}
export type CharacterPasteFailure = { ok: false; reason: 'corrupt' | 'unavailable' | 'invalid' | 'changed' | 'write-failed' }

/** GUI persistence only. The caller validates its supported envelope; no catalog or engine admission. */
export function prepareCharacterPaste(storage: DraftStorage, data: CharacterStorage,
  input: { name: string; profile: SkillProfile }, id: string, folder = ''): { ok: true; candidate: CharacterPasteCandidate } | CharacterPasteFailure {
  if (typeof input.name !== 'string' || !input.name.trim() || !validProfile(input.profile)) return { ok: false, reason: 'invalid' }
  let original: string | null = null
  const disk = readCharacters({ getItem: key => { original = storage.getItem(key); return original }, setItem: () => { throw new Error('Read only') } })
  if (!('data' in disk)) return { ok: false, reason: disk.status }
  // Normalize through the existing allowlist rather than comparing property order or importing extra fields.
  const memory = readCharacters({ getItem: () => JSON.stringify(data), setItem: () => { throw new Error('Read only') } })
  if (memory.status !== 'ok') return { ok: false, reason: 'invalid' }
  if (JSON.stringify(memory.data) !== JSON.stringify(disk.data)) return { ok: false, reason: 'changed' }
  if (folder && !disk.data.folders.some(destination => destination.id === folder)) return { ok: false, reason: 'changed' }
  const names = new Set(disk.data.characters.map(character => character.name))
  let index = 1, name: string
  do {
    const suffix = COPY_SUFFIX + (index > 1 ? ` ${index}` : '')
    name = (input.name.slice(0, 80 - suffix.length) + suffix).trim()
    index++
  } while (names.has(name))
  const character: GuiCharacter = { id, name, folder, profile: copyProfile(input.profile) }
  // Reveal the selected copy in the same write that adds it to the roster.
  const folders = disk.data.folders.map(destination =>
    destination.id === folder && destination.open === false ? { ...destination, open: true } : destination)
  return { ok: true, candidate: { original, character, data: { folders, characters: [...disk.data.characters, character] } } }
}

/** A synchronous localStorage acknowledgement, not a speculative Host save response. */
export function commitCharacterPaste(storage: DraftStorage, candidate: CharacterPasteCandidate): CharacterWriteResult | CharacterPasteFailure {
  let changed: 'changed' | 'corrupt' | null = null
  const result = writeCharacters({
    getItem: key => {
      const actual = storage.getItem(key)
      if (actual !== candidate.original) {
        const current = readCharacters({ getItem: () => actual, setItem: () => { throw new Error('Read only') } })
        changed = current.status === 'corrupt' ? 'corrupt' : 'changed'
        throw new Error('Character library owner changed')
      }
      return actual
    },
    setItem: (key, value) => storage.setItem(key, value),
  }, candidate.data)
  return changed ? { ok: false, reason: changed } : result
}
