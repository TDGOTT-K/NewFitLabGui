import type { DraftStorage } from '../workbench/drafts'

export interface Announcement {
  id: string
  kind: 'info' | 'update'
  title: string
  body: string
  publishedAt: number
  startup: boolean
}

export type AnnouncementReply = { status: 'available'; items: Announcement[] } | { status: 'unavailable' | 'invalid' }
export interface AnnouncementBridge { refresh(): Promise<AnnouncementReply> }

export const ANNOUNCEMENT_READ_KEY = 'newfitlab.gui.announcements.read.v1'
const LIMIT = 300
const validId = (id: unknown): id is string => typeof id === 'string' && !!id.trim() && id.length <= 100
type ReadPreference = { ok: true; ids: string[] } | { ok: false }

export function readAnnouncementPreference(storage: DraftStorage): ReadPreference {
  try {
    const raw = storage.getItem(ANNOUNCEMENT_READ_KEY)
    if (raw === null) return { ok: true, ids: [] }
    if (raw.length > 200_000) return { ok: false }
    const ids: unknown = JSON.parse(raw)
    return Array.isArray(ids) && ids.length <= LIMIT && ids.every(validId) && new Set(ids).size === ids.length
      ? { ok: true, ids } : { ok: false }
  } catch { return { ok: false } }
}

/** Re-read the one owned preference; corrupt/unavailable bytes are never replaced. */
export function markDisplayedAnnouncements(storage: DraftStorage, displayed: readonly string[]): ReadPreference {
  const read = readAnnouncementPreference(storage)
  if (!read.ok) return read
  const ids = [...new Set([...read.ids, ...displayed.filter(validId)])].slice(-LIMIT)
  if (ids.length === read.ids.length && ids.every((id, index) => id === read.ids[index])) return read
  try {
    storage.setItem(ANNOUNCEMENT_READ_KEY, JSON.stringify(ids))
    return { ok: true, ids }
  } catch { return { ok: false } }
}

/** Once interrupted, a return to the library cannot revive this startup enlistment. */
export class AnnouncementStartupWindow {
  private eligible = true
  private readonly started: number

  constructor(started: number) { this.started = started }

  retire() { this.eligible = false }

  take(now: number): boolean {
    const allowed = this.eligible && now >= this.started && now - this.started < 10_000
    this.retire()
    return allowed
  }
}
