import type { CharacterFolder, CharacterStorage } from './model'
import { readCharacters } from './model'

/** Read-only ownership lease; opening a menu never selects, edits or writes. */
export interface FolderContext {
  folder: CharacterFolder
  raw: string | null
  library: string
}
const content = (data: CharacterStorage) => JSON.stringify({
  characters: data.characters.map(character => ({ id: character.id, name: character.name, folder: character.folder,
    profile: { defaultLevel: character.profile.defaultLevel, levels: character.profile.levels } })),
  folders: data.folders.map(folder => ({ id: folder.id, name: folder.name, ...(folder.open === undefined ? {} : { open: folder.open }) })),
})
export function captureFolderContext(data: CharacterStorage, id: string, raw: string | null): FolderContext | null {
  const loaded = readCharacters({ getItem: () => raw, setItem: () => { throw new Error('Read-only folder context') } })
  if (loaded.status !== 'ok' || content(loaded.data) !== content(data)) return null
  const folder = data.folders.find(folder => folder.id === id)
  return folder ? { folder: { ...folder }, raw, library: content(data) } : null
}
export function folderContextMatches(target: FolderContext, data: CharacterStorage, raw: string | null): boolean {
  return raw === target.raw && content(data) === target.library && data.folders.some(folder => folder.id === target.folder.id)
}
/** Frozen public character-manager.js: measured menu dimensions and an 8px inset. */
export function characterMenuPosition(x: number, y: number, width: number, height: number, viewportWidth: number, viewportHeight: number) {
  return { x: Math.max(8, Math.min(x, viewportWidth - width - 8)), y: Math.max(8, Math.min(y, viewportHeight - height - 8)) }
}
