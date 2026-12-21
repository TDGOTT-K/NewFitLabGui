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
  private issued = 0
  private acknowledged = 0

  // The independent import owns its error, never the editor or the next dialog.
  // A late receipt can acknowledge its row without reverting newer selection.
  async saveImported(record: PersonalFit): Promise<Message | null> {
    const order = ++this.issued
    try {
      if (!this.bridge || this.fits.some(row => row.id === record.id)) return { key: 'eft.noSave', params: {} }
      const reply = await this.bridge.save(structuredClone(record))
      if (!reply.ok) return { key: 'personal.failure', params: { code: reply.code } }
      const row = reply.library.fits.find(fit => fit.id === record.id)
      if (!row) return { key: 'eft.noSave', params: {} }
      if (order > this.acknowledged) {
        this.acknowledged = order
        this.fits = reply.library.fits
        this.selectedId = reply.library.selectedId
      } else if (!this.fits.some(fit => fit.id === row.id)) this.fits.push(row)
      return null
    } catch { return { key: 'personal.failure', params: { code: 'LIBRARY_IPC' } } }
  }

  private async receive(call: Promise<LibraryReply>): Promise<boolean> {
    const order = ++this.issued
    try {
      const reply = await call
      if (!reply.ok) { this.error = { key: 'personal.failure', params: { code: reply.code } } satisfies Message; return false }
      this.acknowledged = Math.max(this.acknowledged, order)
      this.fits = reply.library.fits; this.selectedId = reply.library.selectedId; this.error = null
      return true
    } catch { this.error = { key: 'personal.failure', params: { code: 'LIBRARY_IPC' } } satisfies Message; return false }
  }
  async load() { return this.bridge ? this.receive(this.bridge.list()) : false }
  async save(fit: PersonalFit) { return this.bridge ? this.receive(this.bridge.save(fit)) : false }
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
