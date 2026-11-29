import type { PersonalFit } from './personal.svelte'
import type { DraftStorage } from '../workbench/drafts'
import { t } from '../i18n/keyed/messages'

export type FitCopy = Omit<PersonalFit, 'id'>
export const CLIPBOARD_KEY = 'newfitlab.gui.library-clipboard.v1'
const MAX_SESSION = 4 * 1024 * 1024
const fields = ['name', 'notes', 'tags', 'characterName', 'characterId', 'request', 'share', 'appliedPlan']

/** Identity-free, app-local snapshot. Never reads the system clipboard. The
 * existing main-process save admission remains authoritative, including on Paste. */
export function copyPayload(source: FitCopy): FitCopy {
  return structuredClone({ name: source.name, notes: source.notes, tags: $state.snapshot(source.tags),
    characterName: source.characterName,
    ...(source.characterId === undefined ? {} : { characterId: source.characterId }),
    request: $state.snapshot(source.request),
    ...(source.appliedPlan === undefined ? {} : { appliedPlan: $state.snapshot(source.appliedPlan) }),
    ...(source.share === undefined ? {} : { share: $state.snapshot(source.share) }) })
}
function read(storage: DraftStorage | undefined): FitCopy | null {
  try {
    const text = storage?.getItem(CLIPBOARD_KEY)
    if (!text || text.length > MAX_SESSION) return null
    const envelope = JSON.parse(text), value = envelope?.value
    if (envelope?.version !== 1 || !value || Array.isArray(value) ||
      Object.keys(value).some(key => !fields.includes(key)) ||
      typeof value.name !== 'string' || !value.name.trim() || value.name.length > 120 ||
      typeof value.notes !== 'string' || value.notes.length > 4000 ||
      typeof value.characterName !== 'string' || value.characterName.length > 200 ||
      value.characterId !== undefined && (typeof value.characterId !== 'string' || !value.characterId.trim() || value.characterId.length > 80) ||
      !Array.isArray(value.tags) || value.tags.length > 128 || new Set(value.tags).size !== value.tags.length ||
      value.tags.some((tag: unknown) => typeof tag !== 'string' || !tag.trim() || tag.length > 120) ||
      value.request?.schemaVersion !== 'fit-eval-v1' || !Number.isSafeInteger(value.request.hullTypeId) || value.request.hullTypeId <= 0 ||
      !Array.isArray(value.request.modules) || !Array.isArray(value.request.drones)) return null
    return copyPayload(value)
  } catch { return null }
}
function session(): DraftStorage | undefined {
  try { return typeof window === 'undefined' ? undefined : window.sessionStorage } catch { return undefined }
}
export class LibraryClipboard {
  private value = $state<FitCopy | null>(null)
  constructor(private storage: DraftStorage | undefined = session()) { this.value = read(storage) }
  get available() { return this.value !== null }
  copy(source: FitCopy) {
    this.value = copyPayload(source)
    try {
      // JSON's default stringify loses signed zero in opaque fit/share inputs.
      // If lossless session encoding is unavailable, retain the in-memory copy.
      const raw = (JSON as typeof JSON & { rawJSON?: (text: string) => unknown }).rawJSON
      const text = JSON.stringify({ version: 1, value: $state.snapshot(this.value) }, (_key, value: unknown) => {
        if (!Object.is(value, -0)) return value
        if (!raw) throw new Error('Lossless session encoding unavailable')
        return raw('-0')
      })
      if (text.length > MAX_SESSION) throw new Error('Session copy too large')
      this.storage?.setItem(CLIPBOARD_KEY, text)
    } catch {
      // Do not resurrect an older clipboard after a failed replacement write.
      try { this.storage?.setItem(CLIPBOARD_KEY, 'null') } catch { /* Optional retention. */ }
    }
  }
  record(names: Iterable<string>): PersonalFit | null {
    if (!this.value) return null
    const copy = copyPayload(this.value), used = new Set(names), base = copy.name.slice(0, 110)
    // This becomes persisted user content. Match the old canonical suffix, not
    // a name that changes when the display-language preference changes.
    const copySuffix = t('zh-CN', 'library.copySuffix')
    let suffix = copySuffix, n = 2
    while (used.has(base + suffix)) suffix = copySuffix + ' ' + n++
    return { ...copy, id: 'personal-' + crypto.randomUUID(), name: base + suffix }
  }
}
export const libraryClipboard = new LibraryClipboard()
