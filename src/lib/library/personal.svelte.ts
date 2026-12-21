import type { FitEvalRequest } from '../engine/host-contract'
import type { PortableFit } from '../share/types'
import type { FitMetadata } from '../workbench/drafts'
import type { Message } from '../i18n/keyed/messages'
import type { LibraryFit } from './model'
import type { AppliedPlan } from '../loadouts/model'

export interface PersonalFit extends FitMetadata {
  id: string
  characterName: string
  /** GUI-local identity only; request.skills remains the authoritative saved snapshot. */
  characterId?: string
  request: FitEvalRequest
  appliedPlan?: AppliedPlan
  share?: PortableFit
}
export interface PersonalLibrary { version: 1; fits: PersonalFit[]; selectedId: string | null }
export type LibraryReply = { ok: true; library: PersonalLibrary } | { ok: false; code: string }
export interface PersonalFitBridge {
  list(): Promise<LibraryReply>
  save(fit: PersonalFit): Promise<LibraryReply>
  /** Metadata-only update of another saved row; never changes selection. */
  rename?(id: string, name: string): Promise<LibraryReply>
  /** Explicit notes save for another row; retains its full fitting and selection. */
  notes?(id: string, notes: string): Promise<LibraryReply>
  delete(id: string): Promise<LibraryReply>
  select(id: string): Promise<LibraryReply>
}
export const personalRow = (fit: PersonalFit): LibraryFit => ({ id: fit.id, shipId: fit.request.hullTypeId,
  name: fit.name, notes: fit.notes, tags: fit.tags, characterName: fit.characterName })
export class PersonalLibraryStore {
  fits = $state<PersonalFit[]>([])
  selectedId = $state<string | null>(null)
  error = $state<Message | null>(null)
  readonly bridge = typeof window === 'undefined' ? undefined : window.fitlabPersonalFits
  private async receive(call: Promise<LibraryReply>): Promise<boolean> {
    try {
      const reply = await call
      if (!reply.ok) { this.error = { key: 'personal.failure', params: { code: reply.code } } satisfies Message; return false }
      this.fits = reply.library.fits; this.selectedId = reply.library.selectedId; this.error = null
      return true
    } catch { this.error = { key: 'personal.failure', params: { code: 'LIBRARY_IPC' } } satisfies Message; return false }
  }
  async load() { return this.bridge ? this.receive(this.bridge.list()) : false }
  async save(fit: PersonalFit) { return this.bridge ? this.receive(this.bridge.save(fit)) : false }
  /** An image import owns only its fresh row, never the editor selection,
   * another operation's error, or an entire potentially stale library reply. */
  async insertImage(record: PersonalFit): Promise<PersonalFit | Message> {
    const failed: Message = { key: 'draftGuard.saveFailed', params: {} }
    if (!this.bridge || this.fits.some(fit => fit.id === record.id)) return failed
    try {
      const reply = await this.bridge.save(structuredClone(record))
      if (!reply.ok) return { key: 'personal.failure', params: { code: reply.code } } satisfies Message
      const saved = reply.library.fits.find(fit => fit.id === record.id)
      if (!saved) return failed
      if (!this.fits.some(fit => fit.id === saved.id)) this.fits.push(saved)
      return saved
    } catch {
      return { key: 'personal.failure', params: { code: 'LIBRARY_IPC' } } satisfies Message
    }
  }
  async rename(id: string, name: string) {
    if (!this.bridge?.rename) {
      this.error = { key: 'personal.failure', params: { code: 'LIBRARY_IPC' } }
      return false
    }
    return this.receive(this.bridge.rename(id, name))
  }
  async delete(id: string) { return this.bridge ? this.receive(this.bridge.delete(id)) : false }
  async notes(id: string, notes: string) {
    if (!this.bridge?.notes) {
      this.error = { key: 'personal.failure', params: { code: 'LIBRARY_IPC' } }
      return false
    }
    return this.receive(this.bridge.notes(id, notes))
  }
  async select(id: string) { return this.bridge ? this.receive(this.bridge.select(id)) : false }
}
export const personalLibrary = new PersonalLibraryStore()
