import { readCharacters, writeCharacters, type CharacterFolder, type CharacterStorage, type CharacterWriteResult } from './model'
import type { DraftStorage } from '../workbench/drafts'

type FolderElement = Pick<HTMLDetailsElement, 'open' | 'isConnected'>
type SummaryActivation = Pick<MouseEvent, 'isTrusted' | 'defaultPrevented'>
/** Native toggle events also follow programmatic changes; only a summary activation owns a preference. */
export class FolderToggleIntent {
  private pending = new WeakMap<FolderElement, { open: boolean; event: SummaryActivation }>()
  arm(element: FolderElement, event: SummaryActivation, enabled: boolean) {
    if (enabled && element.isConnected && event.isTrusted && !event.defaultPrevented) this.pending.set(element, { open: !element.open, event })
  }
  take(element: FolderElement, enabled: boolean): boolean | undefined {
    const intended = this.pending.get(element)
    this.pending.delete(element)
    return enabled && element.isConnected && intended && !intended.event.defaultPrevented && intended.open === element.open ? intended.open : undefined
  }
}

type FolderWriteResult = Exclude<CharacterWriteResult, { ok: true }> | { ok: true; data: CharacterStorage }
/** Re-read the shared GUI library, changing only one existing user-folder preference. */
export function writeFolderOpen(storage: DraftStorage, id: string, open: boolean): FolderWriteResult {
  const loaded = readCharacters(storage)
  if (!('data' in loaded)) return { ok: false, reason: loaded.status }
  const folder = loaded.data.folders.find(folder => folder.id === id)
  if (!folder || (folder.open !== false) === open) return { ok: true, data: loaded.data }
  const next = { ...loaded.data, folders: loaded.data.folders.map(folder => folder.id === id ? { ...folder, open } : folder) }
  const result = writeCharacters(storage, next)
  return result.ok ? { ok: true, data: next } : result
}

/** Refresh only preferences in the mounted Characters consumer; never replace its editor/profile state. */
export function mergeFolderPreferences(folders: CharacterFolder[], saved: CharacterFolder[]): CharacterFolder[] {
  return folders.map(folder => {
    const current = saved.find(candidate => candidate.id === folder.id)
    if (!current) return folder
    const { open: _previous, ...identity } = folder
    return { ...identity, ...(current.open === undefined ? {} : { open: current.open }) }
  })
}
