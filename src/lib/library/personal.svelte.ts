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
type ListState = { status: 'unavailable' | 'idle' | 'loading' | 'ready' } | { status: 'failed'; error: Message }

export class PersonalLibraryStore {
  fits = $state<PersonalFit[]>([])
  selectedId = $state<string | null>(null)
  error = $state<Message | null>(null)
  readonly bridge = typeof window === 'undefined' ? undefined : window.fitlabPersonalFits
  listState = $state<ListState>({ status: this.bridge ? 'idle' : 'unavailable' })
  private listVersion = 0
  private reading?: Promise<boolean>

  private accept(library: PersonalLibrary) {
    // Every acknowledged mutation supplies a complete snapshot, superseding older reads.
    this.listVersion++
    this.fits = library.fits
    this.selectedId = library.selectedId
    this.listState = { status: 'ready' }
  }
  private async receive(call: Promise<LibraryReply>): Promise<boolean> {
    try {
      const reply = await call
      if (!reply.ok) { this.error = { key: 'personal.failure', params: { code: reply.code } } satisfies Message; return false }
      this.accept(reply.library)
      this.error = null
      return true
    } catch { this.error = { key: 'personal.failure', params: { code: 'LIBRARY_IPC' } } satisfies Message; return false }
  }

  retireLoad() {
    if (this.listState.status !== 'loading') return
    this.listVersion++
    this.listState = { status: 'idle' }
  }

  load(): Promise<boolean> {
    if (!this.bridge) return Promise.resolve(false)
    if (this.listState.status === 'loading' && this.reading) return this.reading
    this.listState = { status: 'loading' }
    this.reading = this.readList(this.bridge, ++this.listVersion, this.reading)
    return this.reading
  }

  private async readList(bridge: PersonalFitBridge, version: number, previous?: Promise<boolean>) {
    // IPC cannot be cancelled. Queue a new entry behind a retired call, skipping
    // entries already left by the time that call settles.
    if (previous) await previous
    if (version !== this.listVersion) return false
    let reply: LibraryReply
    try { reply = await bridge.list() }
    catch { reply = { ok: false, code: 'LIBRARY_IPC' } }
    if (version !== this.listVersion) return false
    if (reply?.ok && reply.library?.version === 1 && Array.isArray(reply.library.fits)) {
      this.accept(reply.library)
      return true
    }
    // A missing snapshot is a transport failure, never an empty personal library.
    const code = reply?.ok === false ? reply.code : 'LIBRARY_IPC'
    this.listState = { status: 'failed', error: { key: 'personal.failure', params: { code } } satisfies Message }
    return false
  }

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
