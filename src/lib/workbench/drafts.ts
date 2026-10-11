import type { LibraryFit } from '../library/model'

/** GUI metadata only. Engine inputs and the frozen fixture are never persisted here. */
export interface FitMetadata { name: string; notes: string; tags: string[] }
export interface DraftStorage { getItem(key: string): string | null; setItem(key: string, value: string): void }
export const DRAFT_KEY = 'newfitlab.gui.fixture-drafts.v1'

export function metadata(fit: FitMetadata): FitMetadata {
  return { name: fit.name, notes: fit.notes, tags: [...fit.tags] }
}

function valid(value: unknown): value is FitMetadata {
  if (!value || typeof value !== 'object') return false
  const v = value as Partial<FitMetadata>
  return typeof v.name === 'string' && !!v.name.trim() && v.name.length <= 120 &&
    typeof v.notes === 'string' && v.notes.length <= 4000 && Array.isArray(v.tags) &&
    v.tags.length <= 30 && v.tags.every(tag => typeof tag === 'string' && !!tag.trim() && tag.length <= 40) &&
    new Set(v.tags).size === v.tags.length
}

export function readDraft(storage: DraftStorage, fit: LibraryFit): FitMetadata {
  try {
    const saved: unknown = JSON.parse(storage.getItem(DRAFT_KEY) ?? 'null')
    if (saved && typeof saved === 'object' && 'fitId' in saved && saved.fitId === fit.id && valid(saved)) {
      return metadata(saved)
    }
  } catch { /* Malformed or blocked GUI storage falls back to the fixed example. */ }
  return metadata(fit)
}

export function writeDraft(storage: DraftStorage, fit: FitMetadata & { id: string }): boolean {
  try {
    if (!valid(fit)) return false
    storage.setItem(DRAFT_KEY, JSON.stringify({ fitId: fit.id, ...metadata(fit) }))
    return true
  } catch { return false }
}
