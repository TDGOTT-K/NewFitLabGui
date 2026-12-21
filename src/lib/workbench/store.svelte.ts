import { exampleFits, type LibraryFit } from '../library/model'
import { metadata, readDraft, writeDraft, type DraftStorage, type FitMetadata } from './drafts'
import type { CatalogClient, CatalogFilter, EquipmentEditRequest } from '../catalog/types'
import { defaultCatalogClient } from '../catalog/adapter'
import { changeRackState, changeState, emptyFitting, engineInput, fittingFromInput, filterTarget, FittingUnavailable, install, moduleAt, remove, transferInstalled, type SlotTarget, type EditTarget, type FittingState } from './fitting'
import { EquipmentDrag, type DropTarget } from './equipment-drag.svelte'
import { evaluateInspector } from './inspector'
import type { FitModule, ModuleState, Rack } from '../engine/types'
import { defaultEngineClient, type EngineClient } from '../engine/client'
import { evaluationLimit, fittingFromShare } from '../share/codec'
import type { PortableFit } from '../share/types'
import { renderMessage, type Message } from '../i18n/keyed/messages'
import type { Language } from '../i18n/languages'
import { personalLibrary, type PersonalFit } from '../library/personal.svelte'
import { copyPayload, type FitCopy } from '../library/clipboard.svelte'
import { HOST_SCHEMA, HostClientError } from '../engine/host-contract'
import { sameDraftValue } from './draft-values'
import { WorkbenchComputation } from './computation.svelte'
import { DerivedComputation, type TargetProfile } from './derived.svelte'
import { EquipmentPreview, type PreviewSource } from './equipment-preview.svelte'
import { applyPlan, type AppliedPlan, type LoadoutPlan, type PlanVersion } from '../loadouts/model'
import { copyProfile, validProfile, type GuiCharacter } from '../characters/model'

/** Only typed local diagnostics and the existing safe Host codes cross the UI edge. */
export function fittingFailure(cause: unknown): Message {
  if (cause instanceof FittingUnavailable) return cause.diagnostic
  if (!(cause instanceof HostClientError)) return { key: 'fitting.queryFailed', params: {} } satisfies Message
  const code = typeof cause.code === 'number' ? String(cause.code)
    : /^[A-Z_]+$/.test(cause.code) ? cause.code : 'ENGINE_FAILURE'
  if (code === 'ENGINE_START') return { key: 'fitting.engineStart', params: { code } } satisfies Message
  if (['ENGINE_EXIT', 'ENGINE_EOF', 'ENGINE_CLOSED'].includes(code)) return { key: 'fitting.engineDisconnected', params: { code } } satisfies Message
  if (code === 'ENGINE_TIMEOUT') return { key: 'fitting.engineTimeout', params: { code } } satisfies Message
  if (['ENGINE_PROTOCOL', 'ENGINE_SCHEMA'].includes(code)) return { key: 'fitting.engineInvalid', params: { code } } satisfies Message
  if (typeof cause.code === 'number') return { key: 'fitting.engineRejected', params: { code } } satisfies Message
  return { key: 'fitting.engineConnectionFailed', params: { code } } satisfies Message
}

type WorkbenchFit = Pick<LibraryFit, 'id' | 'shipId' | 'characterName' | 'name' | 'notes' | 'tags'> & { characterId?: string }
const displayIdentity = (fit: WorkbenchFit) => ({ id: fit.id, shipId: fit.shipId, characterName: fit.characterName,
  ...(fit.characterId === undefined ? {} : { characterId: fit.characterId }) })
interface Snapshot { metadata: FitMetadata; fitting: FittingState; identity?: Pick<WorkbenchFit, 'id' | 'shipId' | 'characterName' | 'characterId'> }
type DraftIntent = { kind: 'fixture'; source: LibraryFit } | { kind: 'personal'; source: PersonalFit }
  | { kind: 'new'; hullTypeId: number; name: string; tags: string[]; signal?: AbortSignal; accepted?: boolean }
  | { kind: 'import'; source: PortableFit; signal?: AbortSignal; accepted?: boolean }
  | { kind: 'quit' }
export type DraftChoice = 'save' | 'discard' | 'cancel'
export type WorkbenchNotice = Message | { kind: 'cancelled'; notice: WorkbenchNotice }
  | { kind: 'rejected'; typeId: number; diagnostic: Message }
type CancellationReason = 'leave' | 'catalog' | 'switch' | 'undo' | 'redo'
const cancellation: Record<CancellationReason, Message> = {
  leave: { key: 'fitting.leave', params: {} } satisfies Message,
  catalog: { key: 'fitting.switchCatalog', params: {} } satisfies Message,
  switch: { key: 'fitting.switchFit', params: {} } satisfies Message,
  undo: { key: 'fitting.undoAction', params: {} } satisfies Message,
  redo: { key: 'fitting.redoAction', params: {} } satisfies Message,
}
/** Composition stays local to the fitting footer; retained descriptors never read locale. */
export function renderWorkbenchNotice(locale: Language, notice: WorkbenchNotice): string {
  if ('kind' in notice) return notice.kind === 'cancelled'
    ? renderMessage(locale, { key: 'fitting.cancelledNotice', params: { message: renderWorkbenchNotice(locale, notice.notice) } } satisfies Message)
    : renderMessage(locale, { key: 'fitting.rejected', params: { typeId: notice.typeId, diagnostic: renderMessage(locale, notice.diagnostic) } } satisfies Message)
  return renderMessage(locale, notice)
}

// Acquire storage lazily inside readDraft/writeDraft's try blocks: even the
// window.localStorage getter can throw when browser persistence is denied.
const guiStorage: DraftStorage = {
  getItem(key) { return localStorage.getItem(key) },
  setItem(key, value) { localStorage.setItem(key, value) },
}

export class WorkbenchStore {
  fit = $state<WorkbenchFit>({ ...displayIdentity(exampleFits[0]!), ...(personalLibrary.bridge ? metadata(exampleFits[0]!) : readDraft(guiStorage, exampleFits[0]!)) })
  fitting = $state<FittingState>(emptyFitting(exampleFits[0]!.shipId))
  input = $derived(engineInput($state.snapshot(this.fitting)))
  past = $state<Snapshot[]>([])
  future = $state<Snapshot[]>([])
  saveLabel = $state<Message>({ key: 'workbenchTitle.draft', params: {} } satisfies Message)
  message = $state<WorkbenchNotice>({ key: 'fitting.initial', params: {} } satisfies Message)
  catalogFilter = $state<CatalogFilter>(null)
  equipmentRequest = $state<EquipmentEditRequest | null>(null)
  equipmentDrag = $state.raw<EquipmentDrag | null>(null)
  get activeDrag() {
    const drag = this.equipmentDrag
    return !this.transition && drag?.current() ? drag : null
  }
  endEquipmentDrag() {
    this.equipmentDrag = null
    this.equipmentPreview.cancel()
  }
  startEquipmentDrag(event: DragEvent, origin: number | SlotTarget, client = this.catalogClient) {
    this.endEquipmentDrag()
    const data = event.dataTransfer
    if (!data || client !== this.catalogClient || this.editorDeleted || this.transition || this.importedEquipment()) {
      event.preventDefault()
      return
    }
    const source = typeof origin === 'number' ? null : { ...origin }
    const live = this.fitting, snapshot = $state.snapshot(live)
    const module = source && moduleAt(live, source)
    const typeId = typeof origin === 'number' ? origin : origin.ammo ? module?.chargeTypeId : module?.typeId
    if (!typeId) { event.preventDefault(); return }
    const owner = this.viewOwner, version = this.computation.inputVersion, engine = this.engineClient
    const current = () => owner === this.viewOwner && client === this.catalogClient && engine === this.engineClient &&
      !this.editorDeleted && version === this.computation.inputVersion &&
      live === this.fitting && (!source || moduleAt(live, source) === module) && sameDraftValue(live, snapshot)
    this.equipmentDrag = new EquipmentDrag(data, typeId, source, snapshot, client, current)
  }
  private currentCatalogClient = $state.raw<CatalogClient>(defaultCatalogClient)
  get catalogClient() { return this.currentCatalogClient }
  set catalogClient(client: CatalogClient) {
    if (client === this.currentCatalogClient) return
    this.cancelPending('catalog')
    this.currentCatalogClient = client
  }
  engineClient = $state.raw<EngineClient>(defaultEngineClient)
  readonly computation = new WorkbenchComputation()
  readonly derived = new DerivedComputation()
  /** Caller-entered comparison conditions, never account/game data or a fitting edit. */
  applicationTarget = $state.raw<TargetProfile | null>(null)
  /** Applied conditions belong to the visible form, not the retained fitting draft. */
  clearApplicationTarget() {
    this.applicationTarget = null
    this.derived.invalidateApplication()
  }
  readonly equipmentPreview = new EquipmentPreview()
  get evaluation() { return this.computation.result }
  get displayEvaluation() { return this.equipmentPreview.evaluation ?? this.computation.evaluation }
  queueEquipmentPreview(typeId: number, source: PreviewSource, explicit?: EditTarget) {
    const catalog = this.catalogClient, engine = this.engineClient, revision = this.revision
    const version = this.computation.inputVersion, baseline = this.computation.evaluation
    const fitting = structuredClone($state.snapshot(this.fitting))
    const selection = JSON.stringify({ filter: this.catalogFilter, selected: this.selectedTarget })
    const target = explicit ?? filterTarget($state.snapshot(this.catalogFilter), $state.snapshot(this.selectedTarget))
    this.equipmentPreview.queue({ typeId, source, target, fitting, catalog, engine,
      ready: this.pendingCount === 0 && this.computation.evaluation?.status === 'received',
      isCurrent: () => revision === this.revision && version === this.computation.inputVersion && baseline === this.computation.evaluation &&
        catalog === this.catalogClient && engine === this.engineClient &&
        JSON.stringify(fitting) === JSON.stringify(this.fitting) &&
        selection === JSON.stringify({ filter: this.catalogFilter, selected: this.selectedTarget }) })
  }
  startComputation() {
    const stopFit = this.computation.start(() => ({ input: this.input, client: this.engineClient,
      unavailable: this.fitting.share ? evaluationLimit(this.fitting.share) : undefined }))
    const request = () => ({ input: this.input, client: this.engineClient,
      blocked: !!(this.fitting.share && evaluationLimit(this.fitting.share)) })
    const stopDerived = this.derived.start(request, () => {
      const application = request()
      return { ...application,
        blocked: application.blocked || this.computation.evaluation?.status !== 'received',
        modulePath: this.selectedTarget && 'rack' in this.selectedTarget ? `${this.selectedTarget.rack}:${this.selectedTarget.index}` : null,
        target: this.applicationTarget }
    })
    return () => { stopFit(); stopDerived() }
  }
  saving = $state(false)
  deletingId = $state<string | null>(null)
  // Old editorFitDeleted is a tombstone, not a replacement with a sample fit.
  editorDeleted = $state(false)
  personalStatus = $state<Message | null>(null)
  selectedTarget = $state<EditTarget | null>(null)
  revision = $state(0)
  transition = $state<{ kind: DraftIntent['kind']; name: string } | null>(null)
  transitionBusy = $state(false)
  transitionError = $state<Message | null>(null)
  quitApproved = $state(false)
  private baselines = $state.raw(new Map<string, Snapshot>())
  private pendingCount = $state(0)
  private intent: DraftIntent | null = null
  private answer: ((approved: boolean) => void) | null = null
  private applying = false
  // A replacement can reuse the same record id. Unlike revision (every edit),
  // this identifies the editable draft lifetime that owns an async Save.
  private draftGeneration = $state(0)
  constructor() { this.markSaved(this.snapshot()) }
  get viewOwner() { return `${this.draftGeneration}:${this.fit.id}` }
  get canSaveFullDraft() { return !!personalLibrary.bridge }
  get dirty() { return !this.editorDeleted && (this.pendingCount > 0 || !sameDraftValue(this.snapshot(), this.baselines.get(this.fit.id))) }
  private markSaved(snapshot: Snapshot) {
    this.baselines = new Map(this.baselines).set(snapshot.identity!.id, structuredClone(snapshot))
  }

  /** Every draft replacement and native close decision enters here. Preparing an
   * intent never resets history, cancels lookups or persists a new selection. */
  private requestTransition(intent: DraftIntent): Promise<boolean> {
    if (this.intent || this.applying || this.transitionBusy) return Promise.resolve(false)
    const sameFixture = intent.kind === 'fixture' && intent.source.id === this.fit.id
    // Returning to the same in-memory fixture is not a replacement. In particular
    // it must not silently cancel pending work or reset selection/history.
    if (sameFixture && !this.saving) return Promise.resolve(true)
    if (!this.saving && !this.dirty) return this.applyTransition(intent)
    this.intent = intent
    this.transition = { kind: intent.kind, name: this.fit.name }
    this.transitionError = null
    return new Promise(resolve => { this.answer = resolve })
  }
  async resolveTransition(choice: DraftChoice) {
    const intent = this.intent
    if (!intent || this.transitionBusy) return
    if (choice === 'cancel') { this.finishTransition(false); return }
    if (choice === 'save' && this.saving) return
    this.transitionBusy = true; this.transitionError = null
    const generation = this.draftGeneration
    try {
      if (choice === 'save') {
        if (!this.canSaveFullDraft) { this.transitionError = { key: 'draftGuard.saveUnavailable', params: {} }; return }
        const saved = await this.savePersonal()
        // The creating/importing form can close/leave while the old draft's Save is in
        // flight. A receipt may acknowledge that write, not revive its intent.
        if (this.intent !== intent) return
        if (!saved) { this.transitionError = personalLibrary.error ?? ({ key: 'draftGuard.saveFailed', params: {} } satisfies Message); return }
        if (generation !== this.draftGeneration || this.dirty) { this.transitionError = { key: 'draftGuard.changedDuringSave', params: {} } satisfies Message; return }
        // Reopening the SAME saved record must not reload the stale row captured
        // before Save. Keep the acknowledged draft/history, not the old snapshot.
        if (intent.kind === 'personal' && intent.source.id === this.fit.id) { this.finishTransition(true); return }
      }
      this.finishTransition(await this.applyTransition(intent))
    } catch { if (this.intent === intent) this.transitionError = { key: 'draftGuard.saveFailed', params: {} } satisfies Message }
    finally { this.transitionBusy = false }
  }
  private finishTransition(approved: boolean) {
    const answer = this.answer
    this.intent = null; this.answer = null; this.transition = null; this.transitionError = null
    answer?.(approved)
  }
  private async applyTransition(intent: DraftIntent): Promise<boolean> {
    if ((intent.kind === 'new' || intent.kind === 'import') && intent.signal?.aborted) return false
    this.applying = true
    try {
      if (intent.kind === 'quit') {
        // Retire waiting saves too: a discarded lookup must not release a new
        // write after close consent. Already-issued writes are not cancelled.
        this.draftGeneration++; this.cancelPending('leave'); this.quitApproved = true
        return true
      }
      this.quitApproved = false
      if (intent.kind === 'fixture') this.replaceFixture(intent.source)
      else if (intent.kind === 'personal') this.replacePersonal(intent.source)
      else if (intent.kind === 'new') {
        this.replaceNew(intent.hullTypeId, intent.name, intent.tags)
        // Creation commits before the awaiting consent acknowledgement resumes.
        // Closing the form cannot cancel or misreport that accepted draft.
        intent.accepted = true
      } else if (intent.kind === 'import') {
        this.replaceImport(intent.source)
        // The commit precedes the awaiting consent acknowledgement. Abort may
        // retire the dialog in that gap, but cannot unaccept its committed fit.
        intent.accepted = true
      }
      return true
    } finally { this.applying = false }
  }
  requestQuit() { this.quitApproved = false; return this.requestTransition({ kind: 'quit' }) }
  revokeQuitApproval() { this.quitApproved = false }
  restoreSelected(source: PersonalFit, revision: number) {
    return revision !== this.revision ? Promise.resolve(false) : this.openPersonal(source)
  }
  /** Caller owns the named confirmation. A delete is not a Save/Discard switch.
   * An old reply may remove its library row, never a replacement editor lifetime. */
  async deletePersonal(id: string) {
    if (!personalLibrary.bridge || this.saving || this.deletingId || this.intent || this.applying || !id.startsWith('personal-')) return false
    const current = this.fit.id === id && !this.editorDeleted
    const saved = personalLibrary.fits.some(fit => fit.id === id)
    if (!saved && !current) return false
    const generation = this.draftGeneration
    this.deletingId = id
    try {
      // Like the old working row without a revision: there is no disk record yet.
      if (saved && !await personalLibrary.delete(id)) return false
      if (current && this.fit.id === id && generation === this.draftGeneration) {
        this.draftGeneration++; this.cancelPending('leave')
        this.editorDeleted = true; this.quitApproved = false
      }
      return true
    } finally { this.deletingId = null }
  }
  private editQueue: Promise<void> = Promise.resolve()
  private pendingEdits = new Set<{ cancel: () => void }>()
  private pendingCargoRows = new Set<{ index: number }>()
  cancelPending(reason: CancellationReason = 'leave') {
    this.equipmentPreview.cancel()
    const cancelled = this.pendingEdits.size > 0
    for (const edit of this.pendingEdits) edit.cancel()
    this.pendingEdits.clear()
    this.pendingCount = 0
    this.pendingCargoRows.clear()
    this.editQueue = Promise.resolve()
    this.equipmentDrag = null
    if (cancelled) this.message = { kind: 'cancelled', notice: cancellation[reason] }
    return cancelled
  }

  /** Fitting edits run in request order against the latest fitting, not the click-time snapshot.
   * Metadata stays immediate and is captured only when an equipment edit commits.
   * Cancellation releases the queue even if an old catalog lookup never settles. */
  private enqueueEdit(apply: (current: FittingState) => FittingState | Promise<FittingState>, message: Message,
    client = this.catalogClient,
    failure: (error: unknown) => WorkbenchNotice = fittingFailure,
    identity?: (current: NonNullable<Snapshot['identity']>) => NonNullable<Snapshot['identity']>, signal?: AbortSignal,
    valid?: (current: FittingState) => boolean): Promise<boolean> {
    if (signal?.aborted) return Promise.resolve(false)
    this.equipmentPreview.cancel()
    if (client !== this.catalogClient) {
      this.message = { kind: 'cancelled', notice: cancellation.catalog }
      return Promise.resolve(false)
    }
    this.revision++; this.quitApproved = false
    const edit = { cancel: () => {} }
    const cancelled = new Promise<void>(resolve => { edit.cancel = resolve })
    this.pendingEdits.add(edit)
    this.pendingCount = this.pendingEdits.size
    // Optional connected UI ownership cancels only this request, not unrelated
    // queued edits. Existing callers retain the same ordered admission path.
    const abort = () => {
      if (!this.pendingEdits.delete(edit)) return
      edit.cancel(); this.pendingCount = this.pendingEdits.size
    }
    signal?.addEventListener('abort', abort, { once: true })
    const predecessor = this.editQueue
    const run = predecessor.then(async () => {
      if (!this.pendingEdits.has(edit)) return false
      try {
        const current = $state.snapshot(this.fitting)
        const check = () => {
          if (valid && !valid(current)) throw new FittingUnavailable({ key: 'fitting.staleTransfer', params: {} })
        }
        check()
        const next = await apply(current)
        if (!this.pendingEdits.has(edit)) return false
        check()
        this.commit({ metadata: metadata(this.fit), fitting: next,
          ...(identity ? { identity: identity(displayIdentity(this.fit)) } : {}) }, personalLibrary.bridge
          ? { key: 'personal.edited', params: {} } satisfies Message : message)
        return true
      } catch (error) {
        if (this.pendingEdits.has(edit)) this.message = failure(error)
        return false
      }
    })
    const done = Promise.race([run, cancelled.then(() => false)]).then(applied => { signal?.removeEventListener('abort', abort); this.pendingEdits.delete(edit); this.pendingCount = this.pendingEdits.size; return applied })
    // A queued cancellation can settle its caller immediately. Subsequent edits
    // still have to wait for the predecessor to commit or be cancelled.
    this.editQueue = predecessor.then(() => done).then(() => {})
    return done
  }
  private editFitting(apply: (current: FittingState) => FittingState, message: Message) {
    if (this.pendingEdits.size) void this.enqueueEdit(apply, message)
    else this.commit({ metadata: metadata(this.fit), fitting: apply($state.snapshot(this.fitting)) }, personalLibrary.bridge
      ? { key: 'personal.edited', params: {} } satisfies Message : message)
  }
  private importedEquipment(): boolean {
    if (!this.fitting.share) return false
    this.message = personalLibrary.bridge ? { key: 'personal.importImmutable', params: {} } satisfies Message
      : { key: 'fitting.importImmutable', params: {} } satisfies Message
    return true
  }
  async applyLoadout(plan: LoadoutPlan | null, options: { signal?: AbortSignal; source?: PlanVersion; customized?: boolean } = {}): Promise<boolean> {
    if (options.signal?.aborted) return false
    if (this.importedEquipment()) return false
    const selected = plan ? structuredClone($state.snapshot(plan)) : null
    const source = options.source && structuredClone(options.source)
    const applied: AppliedPlan | undefined = selected
      ? { plan: { id: selected.id, name: selected.name, items: selected.items },
          ...(source ? { source } : {}), customized: !source || !!options.customized }
      : undefined
    const client = this.catalogClient, engine = this.engineClient
    return this.enqueueEdit(async current => {
      const next = await applyPlan(current, selected ?? { id: 'clear', name: 'clear', items: [] }, client)
      if (options.signal?.aborted) throw new FittingUnavailable({ key: 'fitting.leave', params: {} } satisfies Message)
      // Validate the complete candidate, not a detached loadout. Warnings remain
      // visible in the normal computation; errors/unavailable never replace a fit.
      const result = await engine.evaluateFit(engineInput(next))
      const hasValues = Object.keys(result.stats).length > 0 || Object.values(result.items).some(attributes => Object.keys(attributes).length > 0)
      if (engine !== this.engineClient || result.schemaVersion !== HOST_SCHEMA || !hasValues || result.issues.some(i => i.severity === 'error' || i.code === 'ENGINE_UNAVAILABLE')) {
        throw new FittingUnavailable({ key: 'loadouts.evaluationFailed', params: {} } satisfies Message)
      }
      if (applied) next.appliedPlan = applied
      else delete next.appliedPlan
      return next
    }, { key: 'loadouts.applied', params: {} } satisfies Message, client, fittingFailure, undefined, options.signal)
  }
  importShare(fit: PortableFit, options: { signal?: AbortSignal } = {}) {
    if (options.signal?.aborted) return Promise.resolve(false)
    const intent: DraftIntent = { kind: 'import', source: structuredClone($state.snapshot(fit)), signal: options.signal }
    const cancel = () => { if (this.intent === intent && !intent.accepted) this.finishTransition(false) }
    options.signal?.addEventListener('abort', cancel, { once: true })
    return this.requestTransition(intent).finally(() => options.signal?.removeEventListener('abort', cancel))
  }
  private replaceImport(fit: PortableFit) {
    const fitting = fittingFromShare(fit)
    const wasDeleted = this.editorDeleted
    this.editorDeleted = false
    const cancelled = this.cancelPending('switch')
    const message = cancelled
      ? { key: 'share.importedCancelled', params: { format: fit.format } } satisfies Message
      : { key: 'share.imported', params: { format: fit.format } } satisfies Message
    this.commit({ metadata: metadata(fit), fitting, identity: { id: 'gui-share-' + crypto.randomUUID(), shipId: fit.hullTypeId,
      characterName: fit.pilot || (fit.levels ? '分享技能快照' : '无技能 · 接收方未选择角色') } }, message)
    // There was no live editor to undo into after a confirmed deletion.
    if (wasDeleted) { this.past = []; this.future = [] }
    this.selectedTarget = null; this.catalogFilter = null; this.equipmentRequest = null; this.equipmentDrag = null
  }

  dropEquipment(event: DragEvent, target: DropTarget = null) {
    const drag = this.activeDrag
    if (!drag || !drag.owns(event.dataTransfer, true)) return
    event.preventDefault()
    event.stopPropagation()
    this.endEquipmentDrag()
    if (this.transition || this.editorDeleted || this.importedEquipment()) return
    const { source, typeId } = drag
    if (source) {
      if (target !== 'browser' && (!target || target === 'ship' || 'bay' in target ||
        drag.sameSlot(target) || target.ammo && !source.ammo)) return
      const destination = target === 'browser' ? target : { ...target }
      // The accepted edit owns the source lifetime, not the view's gesture.
      return this.enqueueEdit(current => transferInstalled(current, this.catalogClient, source, destination),
        { key: target === 'browser' ? 'fitting.removed' : 'fitting.applied', params: {} }, this.catalogClient,
        fittingFailure, undefined, undefined, current => drag.current() && sameDraftValue(current, drag.fitting))
    }
    if (target === 'browser') return
    const ship = target === 'ship'
    const slot = target === 'ship' ? null : target
    const filter: CatalogFilter = slot && 'rack' in slot && slot.ammo
      ? { moduleTypeId: moduleAt(this.fitting, slot)?.typeId ?? -1, rack: slot.rack, index: slot.index }
      : slot
    return this.requestEquipmentEdit({ typeId, gesture: 'drag', target: filter }, this.catalogClient, ship)
  }

  async requestEquipmentEdit(request: EquipmentEditRequest, client = this.catalogClient, ship = false) {
    if (this.editorDeleted || this.importedEquipment()) return
    const owner = this.viewOwner, engine = this.engineClient
    this.equipmentRequest = { ...request, target: request.target ? structuredClone($state.snapshot(request.target)) : null }
    const previous = this.message
    this.message = { key: 'fitting.pending', params: { typeId: request.typeId } } satisfies Message
    const pending = this.message, typeId = request.typeId
    const target: EditTarget | 'ship' | null = ship ? 'ship' : structuredClone($state.snapshot(filterTarget(this.equipmentRequest.target, this.selectedTarget)))
    // Catalog copies use the latest queued fitting. Once candidate work
    // starts, the same input generation must still own the result at commit.
    let version: number | undefined
    const valid = (current: FittingState) => owner === this.viewOwner && client === this.catalogClient &&
      engine === this.engineClient && !this.editorDeleted && !this.fitting.share &&
      (version === undefined || version === this.computation.inputVersion) && sameDraftValue(this.fitting, current)
    await this.enqueueEdit(async current => {
      if (request.gesture === 'drag' || client.source === 'engine') version = this.computation.inputVersion
      const preferSelection = request.gesture === 'keyboard' || request.gesture === 'double-click'
      const next = await install(current, client, typeId, target, preferSelection)
      if (client.source === 'engine' && (!target || target === 'ship' || 'rack' in target) && !sameDraftValue(next, current)) {
        if (!valid(current)) throw new FittingUnavailable({ key: 'fitting.staleTransfer', params: {} })
        // The Host owns installation rules. A preview result cannot authorize
        // a write, and a disconnected/partial calculation is not admission.
        const installing = next.input.modules.some(m => m.typeId === typeId && moduleAt(current, m)?.typeId !== typeId)
        if (installing) {
          const baseline = this.computation.evaluation ?? await evaluateInspector(engine, engineInput(current))
          if (baseline.status !== 'received' || baseline.result?.schemaVersion !== HOST_SCHEMA) {
            throw new FittingUnavailable(baseline.error ?? { key: 'fitting.installationFailed', params: {} })
          }
          if (!valid(current)) throw new FittingUnavailable({ key: 'fitting.staleTransfer', params: {} })
        }
        const candidate = await evaluateInspector(engine, engineInput(next))
        if (candidate.status !== 'received' || candidate.result?.schemaVersion !== HOST_SCHEMA ||
          candidate.result.issues.some(issue => issue.severity === 'error')) {
          throw new FittingUnavailable(candidate.error ?? { key: 'fitting.installationFailed', params: {} })
        }
      }
      return next
    }, { key: 'fitting.applied', params: {} }, client,
      error => ({ kind: 'rejected', typeId, diagnostic: fittingFailure(error) }), undefined, undefined, valid)
    if (this.message === pending) this.message = previous
  }

  /** Copy a local/manual profile as one ordered, undoable draft edit; never follow later roster changes. */
  selectCharacter(character: Pick<GuiCharacter, 'id' | 'name' | 'profile'>): Promise<void> {
    if (this.importedEquipment()) return Promise.resolve()
    if (!character || typeof character.id !== 'string' || !character.id.trim() || character.id.length > 80 ||
      typeof character.name !== 'string' || !character.name.trim() || character.name.length > 80 || !validProfile(character.profile)) {
      this.message = { key: 'pilotSelection.invalid', params: {} } satisfies Message; return Promise.resolve()
    }
    const { id, name } = character, profile = copyProfile(character.profile)
    return this.enqueueEdit(current => {
      current.input.skills = copyProfile(profile); return current
    }, { key: 'pilotSelection.changed', params: {} } satisfies Message, this.catalogClient, fittingFailure,
    current => ({ ...current, characterId: id, characterName: name })).then(() => {})
  }

  snapshot(): Snapshot { return { metadata: metadata(this.fit), fitting: $state.snapshot(this.fitting), identity: displayIdentity(this.fit) } }
  commit(next: Snapshot, message: Message) {
    if (this.editorDeleted) return
    next = { ...next, identity: next.identity ?? this.snapshot().identity }
    if (sameDraftValue(this.snapshot(), next)) return
    this.past = [...this.past.slice(-99), this.snapshot()]; this.future = []
    this.restore(next); this.message = message; this.retain()
  }
  private restore(next: Snapshot) {
    if (next.identity && next.identity.id !== this.fit.id) this.draftGeneration++
    this.revision++; this.quitApproved = false
    this.fit = { ...this.fit, ...next.identity, ...metadata(next.metadata) }
    if (next.identity && next.identity.characterId === undefined) delete this.fit.characterId
    this.fitting = structuredClone($state.snapshot(next.fitting))
    this.computation.invalidate()
  }
  private restoreHistory(next: Snapshot) {
    this.restore(next)
    // Compatibility belongs to the previous fitting; category navigation and selection do not.
    if (this.catalogFilter && !('path' in this.catalogFilter)) this.catalogFilter = null
  }
  removeEquipment(target: EditTarget) {
    if (this.importedEquipment()) return
    const selected = structuredClone($state.snapshot(target))
    this.editFitting(current => remove(current, selected), { key: 'fitting.removed', params: {} } satisfies Message)
  }
  removeRack(rack: Rack) {
    if (this.importedEquipment()) return
    this.editFitting(next => {
      next.input.modules = next.input.modules.filter(m => m.rack !== rack)
      return next
    }, { key: 'fitting.rackRemoved', params: {} } satisfies Message)
  }
  removeRackAmmo(rack: Rack) {
    if (this.importedEquipment()) return
    // Use the latest queued fitting and commit once, like single-slot removal.
    // Unloaded members (including explicit null) and every non-ammo field stay intact.
    this.editFitting(next => {
      for (const module of next.input.modules) {
        if (module.rack === rack && module.chargeTypeId != null) delete module.chargeTypeId
      }
      return next
    }, { key: 'fitting.removed', params: {} } satisfies Message)
  }
  async setRackState(rack: Rack, state: ModuleState) {
    if (this.importedEquipment()) return
    const client = this.catalogClient
    await this.enqueueEdit(current => changeRackState(current, client, rack, state),
      { key: 'fitting.rackChanged', params: {} } satisfies Message, client)
  }
  async setModuleState(module: FitModule, state: ModuleState) {
    if (this.importedEquipment()) return
    const client = this.catalogClient, selected = { ...module }
    await this.enqueueEdit(current => changeState(current, client, selected, state), { key: 'fitting.stateChanged', params: {} } satisfies Message, client)
  }
  editInventory(bay: 'drone', typeId: number, count: number, active?: number): void
  editInventory(bay: 'cargo', row: { index: number }, count: number): void
  editInventory(bay: 'drone' | 'cargo', identity: number | { index: number }, count: number, active?: number) {
    if (this.importedEquipment()) return
    if (!Number.isSafeInteger(count) || count < 0 || count > 100000 ||
      active !== undefined && (!Number.isSafeInteger(active) || active < 0 || active > count)) return
    // Cargo rows may share a typeId. Copy the clicked position, not its item type.
    const row = bay === 'cargo' && typeof identity !== 'number' ? { index: identity.index } : null
    if (bay === 'cargo' && (!row || !Number.isSafeInteger(row.index) || row.index < 0 || !this.fitting.cargo[row.index])) return
    if (row) this.pendingCargoRows.add(row)
    this.editFitting(next => {
      try {
        if (bay === 'drone') {
          const entry = next.drones.find(entry => entry.typeId === identity)
          if (!entry) return next
          entry.count = count; entry.active = Math.min(active ?? entry.active, count)
          next.drones = next.drones.filter(entry => entry.count > 0).map((entry, index) => ({ ...entry, index }))
        } else if (row) {
          const entry = next.cargo[row.index]
          if (!entry) return next
          if (count === 0) {
            next.cargo.splice(row.index, 1)
            // Earlier queued removals shift later positions. Invalidate requests
            // for this removed row; never retarget them to its same-type neighbor.
            for (const pending of this.pendingCargoRows) {
              if (pending === row) continue
              if (pending.index === row.index) pending.index = -1
              else if (pending.index > row.index) pending.index--
            }
          } else entry.count = count
        }
        return next
      } finally {
        if (row) this.pendingCargoRows.delete(row)
      }
    }, { key: 'fitting.inventoryChanged', params: {} } satisfies Message)
  }

  open(source: LibraryFit) {
    const personal = personalLibrary.fits.find(fit => fit.id === source.id)
    // An unsaved working row opens its existing editor; a stale deleted row
    // must not reconstruct empty equipment through the fixture path.
    if (!personal && source.id.startsWith('personal-')) return Promise.resolve(source.id === this.fit.id && !this.editorDeleted)
    return personal ? this.openPersonal(personal) : this.requestTransition({ kind: 'fixture', source: structuredClone($state.snapshot(source)) })
  }
  private replaceFixture(source: LibraryFit) {
    this.editorDeleted = false
    const cancelled = this.cancelPending('switch')
    this.selectedTarget = null
    this.catalogFilter = null; this.equipmentRequest = null; this.equipmentDrag = null
    if (this.fit.id !== source.id) {
      this.draftGeneration++
      this.fit = { ...displayIdentity(source), ...(personalLibrary.bridge ? metadata(source) : readDraft(guiStorage, source)) }
      this.fitting = emptyFitting(source.shipId)
      this.past = []; this.future = []
      this.revision++
      this.markSaved(this.snapshot())
    }
    this.retain()
    if (personalLibrary.bridge) this.message = { key: cancelled ? 'personal.cancelled' : 'personal.sample', params: {} } satisfies Message
    if (cancelled && !personalLibrary.bridge && !('kind' in this.message && this.message.kind === 'cancelled')) this.message = { kind: 'cancelled', notice: this.message }
  }

  openPersonal(source: PersonalFit) { return this.requestTransition({ kind: 'personal', source: structuredClone($state.snapshot(source)) }) }
  private replacePersonal(source: PersonalFit) {
    this.editorDeleted = false
    this.draftGeneration++
    const cancelled = this.cancelPending('switch')
    const { schemaVersion: _schema, ...input } = structuredClone($state.snapshot(source.request))
    this.fit = { ...displayIdentity({ ...source, shipId: input.hullTypeId }), ...metadata(source) }
    this.fitting = fittingFromInput(input)
    if (source.share) this.fitting.share = structuredClone($state.snapshot(source.share))
    else if (source.appliedPlan) this.fitting.appliedPlan = structuredClone($state.snapshot(source.appliedPlan))
    this.past = []; this.future = []; this.computation.invalidate()
    this.selectedTarget = null; this.catalogFilter = null; this.equipmentRequest = null; this.equipmentDrag = null
    this.personalStatus = { key: 'personal.saved', params: {} } satisfies Message
    this.revision++; this.markSaved(this.snapshot())
    this.message = cancelled ? { key: 'personal.cancelled', params: {} } satisfies Message : this.personalStatus
    void personalLibrary.select(source.id).then(selected => {
      if (!selected && this.fit.id === source.id && personalLibrary.error) this.message = personalLibrary.error
    })
  }

  newPersonal(hullTypeId: number, name = 'Fit', options: { tags?: string[]; signal?: AbortSignal } = {}) {
    if (options.signal?.aborted) return Promise.resolve(false)
    const intent: DraftIntent = { kind: 'new', hullTypeId, name, tags: [...(options.tags ?? [])], signal: options.signal }
    const cancel = () => { if (this.intent === intent && !intent.accepted) this.finishTransition(false) }
    options.signal?.addEventListener('abort', cancel, { once: true })
    return this.requestTransition(intent).finally(() => options.signal?.removeEventListener('abort', cancel))
  }
  private replaceNew(hullTypeId: number, name: string, tags: string[]) {
    this.editorDeleted = false
    this.draftGeneration++
    const cancelled = this.cancelPending('switch')
    this.fit = { id: 'personal-' + crypto.randomUUID(), shipId: hullTypeId, characterName: '', name, notes: '', tags: [...tags] }
    this.fitting = emptyFitting(hullTypeId)
    this.past = []; this.future = []; this.computation.invalidate()
    this.selectedTarget = null; this.catalogFilter = null; this.equipmentRequest = null; this.equipmentDrag = null
    this.personalStatus = { key: 'personal.unsaved', params: {} } satisfies Message
    this.revision++
    this.message = cancelled ? { key: 'personal.cancelled', params: {} } satisfies Message : this.personalStatus
  }

  /** Copy exactly the accepted visible snapshot now, not a later queued edit or
   * the saved version of a dirty current row. No compute, save or history edit. */
  copyPersonal(id: string): FitCopy | null {
    if (!id.startsWith('personal-')) return null
    if (id === this.fit.id) {
      if (this.editorDeleted || this.deletingId === id) return null
      const snapshot = this.snapshot()
      return copyPayload({ ...snapshot.metadata, characterName: this.fit.characterName,
        ...(snapshot.identity?.characterId === undefined ? {} : { characterId: snapshot.identity.characterId }),
        request: { ...engineInput(snapshot.fitting), schemaVersion: HOST_SCHEMA },
        ...(snapshot.fitting.appliedPlan ? { appliedPlan: snapshot.fitting.appliedPlan } : {}),
        ...(snapshot.fitting.share ? { share: snapshot.fitting.share } : {}) })
    }
    const saved = personalLibrary.fits.find(fit => fit.id === id)
    return saved && this.deletingId !== id ? copyPayload(saved) : null
  }

  async savePersonal(duplicate = false) {
    if (!personalLibrary.bridge || this.saving || this.deletingId || this.editorDeleted) return false
    this.saving = true; this.personalStatus = { key: 'personal.pending', params: {} } satisfies Message
    const requestedId = this.fit.id
    const generation = this.draftGeneration
    try {
      // Save after every requested edit has committed, including overlapping lookups.
      while (this.pendingEdits.size && generation === this.draftGeneration) await this.editQueue
      if (generation !== this.draftGeneration || this.fit.id !== requestedId) return false
      const originalId = requestedId, snapshot = this.snapshot()
      const id = !duplicate && originalId.startsWith('personal-') ? originalId : 'personal-' + crypto.randomUUID()
      const record: PersonalFit = { id, ...metadata(snapshot.metadata), characterName: this.fit.characterName,
        ...(snapshot.identity?.characterId === undefined ? {} : { characterId: snapshot.identity.characterId }),
        request: { ...engineInput(snapshot.fitting), schemaVersion: HOST_SCHEMA },
        ...(snapshot.fitting.appliedPlan ? { appliedPlan: snapshot.fitting.appliedPlan } : {}),
        ...(snapshot.fitting.share ? { share: structuredClone(snapshot.fitting.share) } : {}) }
      const saved = await personalLibrary.save(record)
      // A successful disk write is still acknowledged to its caller, but cannot
      // mutate a new/reopened draft even if it has returned to the SAME id.
      if (generation === this.draftGeneration && this.fit.id === originalId) {
        const unchanged = sameDraftValue(this.snapshot(), snapshot)
        if (saved) {
          this.fit.id = id
          if (id !== originalId) this.revision++
          // Saving a sample copy or duplicate creates a new editable identity. Undo
          // must stay in that personal fit, not switch back into its read-only source.
          const reidentify = (entry: Snapshot): Snapshot => entry.identity?.id === originalId
            ? { ...entry, identity: { ...entry.identity, id } } : entry
          this.past = this.past.map(reidentify); this.future = this.future.map(reidentify)
          this.markSaved({ ...snapshot, identity: { ...snapshot.identity!, id } })
        }
        this.personalStatus = saved ? unchanged ? { key: 'personal.saved', params: {} } satisfies Message
          : { key: 'personal.unsaved', params: {} } satisfies Message
          : personalLibrary.error
        if (this.personalStatus) this.message = this.personalStatus
      }
      return saved
    } finally { this.saving = false }
  }

  /** Old Library rename explicitly saves the current working snapshot, not the
   * older library row. Only a successful, still-owned receipt may replace it. */
  async renamePersonal(id: string, name: string) {
    name = name.trim()
    if (!personalLibrary.bridge || this.saving || this.deletingId || (this.editorDeleted && this.fit.id === id) || this.intent || this.applying || !name || name.length > 120) return false
    const current = this.fit.id === id, generation = this.draftGeneration
    if (!id.startsWith('personal-') || !current && !personalLibrary.fits.some(fit => fit.id === id)) return false
    this.saving = true
    try {
      if (!current) return await personalLibrary.rename(id, name)
      while (this.pendingEdits.size && generation === this.draftGeneration) await this.editQueue
      if (generation !== this.draftGeneration || this.fit.id !== id) return false
      const snapshot = this.snapshot(), revision = this.revision
      const record: PersonalFit = { id, ...metadata(snapshot.metadata), name, characterName: this.fit.characterName,
        ...(snapshot.identity?.characterId === undefined ? {} : { characterId: snapshot.identity.characterId }),
        request: { ...engineInput(snapshot.fitting), schemaVersion: HOST_SCHEMA },
        ...(snapshot.fitting.appliedPlan ? { appliedPlan: snapshot.fitting.appliedPlan } : {}),
        ...(snapshot.fitting.share ? { share: structuredClone(snapshot.fitting.share) } : {}) }
      if (!await personalLibrary.save(record)) return false
      if (generation === this.draftGeneration && this.fit.id === id) {
        // Pending edits and edit/undo can leave equal snapshot values while
        // owning newer work/history. A receipt must not cancel or reset them.
        if (revision === this.revision && sameDraftValue(this.snapshot(), snapshot)) this.replacePersonal(record)
        else {
          // A newer edit remains unsaved; never overwrite it with this receipt.
          this.markSaved({ ...snapshot, metadata: { ...snapshot.metadata, name } })
          this.personalStatus = { key: 'personal.unsaved', params: {} }
        }
      }
      return true
    } finally { this.saving = false }
  }

  /** Library notes explicitly saves the full current draft, without replacing
   * its history or cancelling newer work. Receipts own a generation/revision. */
  async saveLibraryNotes(id: string, notes: string) {
    if (!personalLibrary.bridge || this.saving || this.deletingId || this.intent || this.applying ||
      (this.editorDeleted && this.fit.id === id) || typeof notes !== 'string' || notes.length > 4000) return false
    notes = notes.trim()
    const current = this.fit.id === id, generation = this.draftGeneration
    if (!id.startsWith('personal-') || !current && !personalLibrary.fits.some(fit => fit.id === id)) return false
    this.saving = true
    const promote = () => {
      // Old Library notes prepends its returned row. Change only presentation
      // order, not persisted selection/content or another editor's lifetime.
      const saved = personalLibrary.fits.find(fit => fit.id === id)
      if (saved) personalLibrary.fits = [saved, ...personalLibrary.fits.filter(fit => fit.id !== id)]
    }
    try {
      if (!current) {
        const saved = await personalLibrary.notes(id, notes)
        if (saved) promote()
        return saved
      }
      while (this.pendingEdits.size && generation === this.draftGeneration) await this.editQueue
      if (generation !== this.draftGeneration || this.fit.id !== id) return false
      const snapshot = this.snapshot(), revision = this.revision
      const record: PersonalFit = { id, ...metadata(snapshot.metadata), notes, characterName: this.fit.characterName,
        ...(snapshot.identity?.characterId === undefined ? {} : { characterId: snapshot.identity.characterId }),
        request: { ...engineInput(snapshot.fitting), schemaVersion: HOST_SCHEMA },
        ...(snapshot.fitting.appliedPlan ? { appliedPlan: snapshot.fitting.appliedPlan } : {}),
        ...(snapshot.fitting.share ? { share: structuredClone(snapshot.fitting.share) } : {}) }
      if (!await personalLibrary.save(record)) return false
      promote()
      if (generation === this.draftGeneration && this.fit.id === id) {
        this.markSaved({ ...snapshot, metadata: { ...snapshot.metadata, notes } })
        const owned = revision === this.revision && sameDraftValue(this.snapshot(), snapshot)
        if (owned && this.fit.notes !== notes) { this.fit.notes = notes; this.revision++; this.quitApproved = false }
        const status = { key: owned ? 'personal.saved' : 'personal.unsaved', params: {} } satisfies Message
        this.personalStatus = status; this.message = status
      }
      return true
    } finally { this.saving = false }
  }

  edit(next: FitMetadata, message: Message) {
    this.commit({ metadata: metadata(next), fitting: $state.snapshot(this.fitting) }, message)
  }

  undo() {
    if (this.editorDeleted) return
    const cancelled = this.cancelPending('undo')
    const previous = this.past.at(-1)
    if (!previous) return
    this.future = [...this.future, this.snapshot()]
    this.past = this.past.slice(0, -1)
    this.restoreHistory(previous)
    this.message = { key: 'fitting.undone', params: {} } satisfies Message; this.retain()
    if (cancelled) this.message = { kind: 'cancelled', notice: this.message }
  }

  redo() {
    if (this.editorDeleted) return
    const cancelled = this.cancelPending('redo')
    const next = this.future.at(-1)
    if (!next) return
    this.past = [...this.past, this.snapshot()]
    this.future = this.future.slice(0, -1)
    this.restoreHistory(next)
    this.message = { key: 'fitting.redone', params: {} } satisfies Message; this.retain()
    if (cancelled) this.message = { kind: 'cancelled', notice: this.message }
  }

  retain(explicit = false) {
    if (this.editorDeleted) return
    if (personalLibrary.bridge) {
      if (explicit) void this.savePersonal()
      else this.personalStatus = this.fit.id.startsWith('personal-') ? { key: 'personal.unsaved', params: {} } satisfies Message
        : { key: 'personal.sample', params: {} } satisfies Message
      return
    }
    if (this.fitting.share) {
      this.saveLabel = { key: 'workbenchTitle.importedDraft', params: {} } satisfies Message
      if (explicit) this.message = { key: 'fitting.importRetained', params: {} } satisfies Message
      return
    }
    const saved = writeDraft(guiStorage, this.fit)
    // Browser storage acknowledges metadata only, never the full fitting input.
    const baseline = this.baselines.get(this.fit.id)
    if (saved && baseline) this.markSaved({ ...baseline, metadata: metadata(this.fit) })
    this.saveLabel = saved ? (explicit ? { key: 'workbenchTitle.savedDraft', params: {} } satisfies Message
      : { key: 'workbenchTitle.retainedDraft', params: {} } satisfies Message)
      : { key: 'workbenchTitle.failedDraft', params: {} } satisfies Message
    if (explicit || !saved) this.message = saved ? { key: 'fitting.draftSaved', params: {} } satisfies Message : { key: 'fitting.storageFailed', params: {} } satisfies Message
    if (explicit && saved && (this.fitting.input.modules.length || this.fitting.drones.length || this.fitting.cargo.length)) {
      this.message = { key: 'fitting.inventoryRetained', params: {} } satisfies Message
    }
  }
}

export const workbench = new WorkbenchStore()
