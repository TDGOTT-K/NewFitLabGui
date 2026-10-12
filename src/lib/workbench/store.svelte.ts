import { exampleFits, type LibraryFit } from '../library/model'
import { metadata, readDraft, writeDraft, type DraftStorage, type FitMetadata } from './drafts'
import type { CatalogClient, CatalogFilter, EquipmentEditRequest } from '../catalog/types'
import { defaultCatalogClient } from '../catalog/adapter'
import { changeState, emptyFitting, engineInput, fittingFromInput, filterTarget, install, remove, type EditTarget, type FittingState } from './fitting'
import type { FitModule, FitResult, ModuleState, Rack } from '../engine/types'
import { defaultEngineClient, type EngineClient } from '../engine/client'
import { fittingFromShare } from '../share/codec'
import type { PortableFit } from '../share/types'
import type { Message } from '../i18n/keyed/messages'
import { personalLibrary, type PersonalFit } from '../library/personal.svelte'
import { HOST_SCHEMA } from '../engine/host-contract'

type WorkbenchFit = Pick<LibraryFit, 'id' | 'shipId' | 'characterName' | 'name' | 'notes' | 'tags'>
const displayIdentity = (fit: WorkbenchFit) => ({ id: fit.id, shipId: fit.shipId, characterName: fit.characterName })
interface Snapshot { metadata: FitMetadata; fitting: FittingState; identity?: Pick<WorkbenchFit, 'id' | 'shipId' | 'characterName'> }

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
  message = $state<string | Message>('装配已保留，计算不可用：参考环境不连接计算引擎，也不修改存档')
  catalogFilter = $state<CatalogFilter>(null)
  equipmentRequest = $state<EquipmentEditRequest | null>(null)
  equipmentDrag = $state<number | null>(null)
  private currentCatalogClient = $state.raw<CatalogClient>(defaultCatalogClient)
  get catalogClient() { return this.currentCatalogClient }
  set catalogClient(client: CatalogClient) {
    if (client === this.currentCatalogClient) return
    this.cancelPending('切换目录客户端')
    this.currentCatalogClient = client
  }
  engineClient = $state.raw<EngineClient>(defaultEngineClient)
  evaluation = $state.raw<FitResult | null>(null)
  saving = $state(false)
  personalStatus = $state<Message | null>(null)
  selectedTarget = $state<EditTarget | null>(null)
  private editQueue: Promise<void> = Promise.resolve()
  private pendingEdits = new Set<{ cancel: () => void }>()
  cancelPending(reason = '离开装配工作台') {
    const cancelled = this.pendingEdits.size > 0
    for (const edit of this.pendingEdits) edit.cancel()
    this.pendingEdits.clear()
    this.editQueue = Promise.resolve()
    this.equipmentDrag = null
    if (cancelled) this.message = `${reason} · 待处理装备编辑已取消`
    return cancelled
  }

  /** Fitting edits run in request order against the latest fitting, not the click-time snapshot.
   * Metadata stays immediate and is captured only when an equipment edit commits.
   * Cancellation releases the queue even if an old catalog lookup never settles. */
  private enqueueEdit(apply: (current: FittingState) => FittingState | Promise<FittingState>, message: string | Message,
    client = this.catalogClient,
    failure = (error: unknown) => error instanceof Error ? error.message : '目录查询失败；装配未修改'): Promise<void> {
    if (client !== this.catalogClient) {
      this.message = '切换目录客户端 · 待处理装备编辑已取消'
      return Promise.resolve()
    }
    const edit = { cancel: () => {} }
    const cancelled = new Promise<void>(resolve => { edit.cancel = resolve })
    this.pendingEdits.add(edit)
    const run = this.editQueue.then(async () => {
      if (!this.pendingEdits.has(edit)) return
      try {
        const next = await apply($state.snapshot(this.fitting))
        if (!this.pendingEdits.has(edit)) return
        this.commit({ metadata: metadata(this.fit), fitting: next }, personalLibrary.bridge && typeof message === 'string'
          ? { key: 'personal.edited', params: {} } satisfies Message : message)
      } catch (error) {
        if (this.pendingEdits.has(edit)) this.message = failure(error)
      }
    })
    const done = Promise.race([run, cancelled]).then(() => { this.pendingEdits.delete(edit) })
    this.editQueue = done
    return done
  }
  private editFitting(apply: (current: FittingState) => FittingState, message: string) {
    if (this.pendingEdits.size) void this.enqueueEdit(apply, message)
    else this.commit({ metadata: metadata(this.fit), fitting: apply($state.snapshot(this.fitting)) }, personalLibrary.bridge
      ? { key: 'personal.edited', params: {} } satisfies Message : message)
  }
  private importedEquipment(): boolean {
    if (!this.fitting.share) return false
    this.message = personalLibrary.bridge ? { key: 'personal.importImmutable', params: {} } satisfies Message
      : '导入装备快照仅在本窗口保留；装备编辑尚未接入，便携字段未修改'
    return true
  }
  importShare(fit: PortableFit) {
    const fitting = fittingFromShare(fit)
    const cancelled = this.cancelPending('切换装配')
    const message = cancelled
      ? { key: 'share.importedCancelled', params: { format: fit.format } } satisfies Message
      : { key: 'share.imported', params: { format: fit.format } } satisfies Message
    this.commit({ metadata: metadata(fit), fitting, identity: { id: 'gui-share-' + crypto.randomUUID(), shipId: fit.hullTypeId,
      characterName: fit.pilot || (fit.levels ? '分享技能快照' : '无技能 · 接收方未选择角色') } }, message)
    this.selectedTarget = null; this.catalogFilter = null; this.equipmentRequest = null; this.equipmentDrag = null
  }

  dropEquipment(event: DragEvent, target: EditTarget | null = this.selectedTarget) {
    const typeId = this.equipmentDrag
    if (typeId === null || event.dataTransfer?.getData('application/x-newfitlab-catalog-type') !== String(typeId)) return
    event.preventDefault()
    event.stopPropagation()
    const filter: CatalogFilter = target && 'rack' in target && target.ammo
      ? { moduleTypeId: this.fitting.input.modules.find(m => m.rack === target.rack && m.index === target.index)?.typeId ?? -1, rack: target.rack, index: target.index }
      : target
    void this.requestEquipmentEdit({ typeId, gesture: 'drag', target: filter })
    this.equipmentDrag = null
  }

  async requestEquipmentEdit(request: EquipmentEditRequest, client = this.catalogClient) {
    if (this.importedEquipment()) return
    this.equipmentRequest = { ...request, target: request.target ? structuredClone($state.snapshot(request.target)) : null }
    this.message = `装备编辑请求 · ${request.typeId} · 正在查询目录元数据；装配未修改`
    const typeId = request.typeId
    const target = structuredClone($state.snapshot(filterTarget(this.equipmentRequest.target, this.selectedTarget)))
    await this.enqueueEdit(current => install(current, client, typeId, target),
      personalLibrary.bridge ? { key: 'personal.edited', params: {} } satisfies Message : '装备编辑已应用 · 仅保留于本窗口 GUI；计算不可用', client,
      error => `装备编辑请求 · ${typeId} · ${error instanceof Error ? error.message : '目录查询失败'}；装配未修改`)
  }

  snapshot(): Snapshot { return { metadata: metadata(this.fit), fitting: $state.snapshot(this.fitting), identity: { id: this.fit.id, shipId: this.fit.shipId, characterName: this.fit.characterName } } }
  commit(next: Snapshot, message: string | Message) {
    next = { ...next, identity: next.identity ?? this.snapshot().identity }
    if (JSON.stringify(this.snapshot()) === JSON.stringify(next)) return
    this.past = [...this.past.slice(-99), this.snapshot()]; this.future = []
    this.restore(next); this.message = message; this.retain()
  }
  private restore(next: Snapshot) {
    this.fit = { ...this.fit, ...next.identity, ...metadata(next.metadata) }
    this.fitting = structuredClone($state.snapshot(next.fitting))
    this.evaluation = null
  }
  removeEquipment(target: EditTarget) {
    if (this.importedEquipment()) return
    const selected = structuredClone($state.snapshot(target))
    this.editFitting(current => remove(current, selected), '已卸载装备或弹药 · 可撤销；计算不可用')
  }
  removeRack(rack: Rack) {
    if (this.importedEquipment()) return
    this.editFitting(next => {
      next.input.modules = next.input.modules.filter(m => m.rack !== rack)
      return next
    }, '已卸载整组装备及弹药 · 可撤销；计算不可用')
  }
  async setRackState(rack: Rack, state: ModuleState) {
    if (this.importedEquipment()) return
    const client = this.catalogClient
    await this.enqueueEdit(async next => {
      for (const module of next.input.modules.filter(m => m.rack === rack)) next = await changeState(next, client, module, state)
      return next
    }, '整组装备状态已修改 · 可撤销；计算不可用', client)
  }
  async setModuleState(module: FitModule, state: ModuleState) {
    if (this.importedEquipment()) return
    const client = this.catalogClient, selected = { ...module }
    await this.enqueueEdit(current => changeState(current, client, selected, state), '装备状态已修改 · 可撤销；计算不可用', client)
  }
  editInventory(bay: 'drone' | 'cargo', typeId: number, count: number, active?: number) {
    if (this.importedEquipment()) return
    if (!Number.isSafeInteger(count) || count < 0 || count > 100000 ||
      active !== undefined && (!Number.isSafeInteger(active) || active < 0 || active > count)) return
    this.editFitting(next => {
      if (bay === 'drone') {
        const entry = next.drones.find(entry => entry.typeId === typeId)
        if (!entry) return next
        entry.count = count; entry.active = Math.min(active ?? entry.active, count)
        next.drones = next.drones.filter(entry => entry.count > 0).map((entry, index) => ({ ...entry, index }))
      } else {
        const entry = next.cargo.find(entry => entry.typeId === typeId)
        if (!entry) return next
        entry.count = count; next.cargo = next.cargo.filter(entry => entry.count > 0)
      }
      return next
    }, 'GUI 库存已修改 · 可撤销；容量与出动限制未计算')
  }

  open(source: LibraryFit) {
    const personal = personalLibrary.fits.find(fit => fit.id === source.id)
    if (personal) { this.openPersonal(personal); return }
    const cancelled = this.cancelPending('切换装配')
    this.selectedTarget = null
    this.catalogFilter = null; this.equipmentRequest = null; this.equipmentDrag = null
    if (this.fit.id !== source.id) {
      this.fit = { ...displayIdentity(source), ...(personalLibrary.bridge ? metadata(source) : readDraft(guiStorage, source)) }
      this.fitting = emptyFitting(source.shipId)
      this.past = []; this.future = []
    }
    this.retain()
    if (personalLibrary.bridge) this.message = { key: cancelled ? 'personal.cancelled' : 'personal.sample', params: {} } satisfies Message
    if (cancelled && typeof this.message === 'string' && !this.message.includes('待处理装备编辑已取消')) this.message += ' · 待处理装备编辑已取消'
  }

  openPersonal(source: PersonalFit) {
    const cancelled = this.cancelPending('切换装配')
    const { schemaVersion: _schema, ...input } = structuredClone($state.snapshot(source.request))
    this.fit = { ...displayIdentity({ ...source, shipId: input.hullTypeId }), ...metadata(source) }
    this.fitting = fittingFromInput(input)
    if (source.share) this.fitting.share = structuredClone($state.snapshot(source.share))
    this.past = []; this.future = []; this.evaluation = null
    this.selectedTarget = null; this.catalogFilter = null; this.equipmentRequest = null; this.equipmentDrag = null
    this.personalStatus = { key: 'personal.saved', params: {} } satisfies Message
    this.message = cancelled ? { key: 'personal.cancelled', params: {} } satisfies Message : this.personalStatus
    void personalLibrary.select(source.id).then(selected => {
      if (!selected && this.fit.id === source.id && personalLibrary.error) this.message = personalLibrary.error
    })
  }

  newPersonal(hullTypeId: number, name = 'Fit') {
    const cancelled = this.cancelPending('切换装配')
    this.fit = { id: 'personal-' + crypto.randomUUID(), shipId: hullTypeId, characterName: '', name, notes: '', tags: [] }
    this.fitting = emptyFitting(hullTypeId)
    this.past = []; this.future = []; this.evaluation = null
    this.selectedTarget = null; this.catalogFilter = null; this.equipmentRequest = null; this.equipmentDrag = null
    this.personalStatus = { key: 'personal.unsaved', params: {} } satisfies Message
    this.message = cancelled ? { key: 'personal.cancelled', params: {} } satisfies Message : this.personalStatus
  }

  async savePersonal(duplicate = false) {
    if (!personalLibrary.bridge || this.saving) return false
    this.saving = true; this.personalStatus = { key: 'personal.pending', params: {} } satisfies Message
    const requestedId = this.fit.id
    try {
      // Save after every requested edit has committed, including overlapping lookups.
      while (this.pendingEdits.size) await this.editQueue
      if (this.fit.id !== requestedId) return false
      const originalId = requestedId, snapshot = this.snapshot()
      const id = !duplicate && originalId.startsWith('personal-') ? originalId : 'personal-' + crypto.randomUUID()
      const record: PersonalFit = { id, ...metadata(snapshot.metadata), characterName: this.fit.characterName,
        request: { ...engineInput(snapshot.fitting), schemaVersion: HOST_SCHEMA },
        ...(snapshot.fitting.share ? { share: structuredClone(snapshot.fitting.share) } : {}) }
      const saved = await personalLibrary.save(record)
      if (this.fit.id === originalId) {
        const unchanged = JSON.stringify(this.snapshot()) === JSON.stringify(snapshot)
        if (saved) {
          this.fit.id = id
          // Saving a sample copy or duplicate creates a new editable identity. Undo
          // must stay in that personal fit, not switch back into its read-only source.
          const reidentify = (entry: Snapshot): Snapshot => entry.identity?.id === originalId
            ? { ...entry, identity: { ...entry.identity, id } } : entry
          this.past = this.past.map(reidentify); this.future = this.future.map(reidentify)
        }
        this.personalStatus = saved ? unchanged ? { key: 'personal.saved', params: {} } satisfies Message
          : { key: 'personal.unsaved', params: {} } satisfies Message
          : personalLibrary.error
        if (this.personalStatus) this.message = this.personalStatus
      }
      return saved
    } finally { this.saving = false }
  }

  edit(next: FitMetadata, message: string | Message) {
    this.commit({ metadata: metadata(next), fitting: $state.snapshot(this.fitting) }, message)
  }

  undo() {
    const cancelled = this.cancelPending('撤销')
    const previous = this.past.at(-1)
    if (!previous) return
    this.future = [...this.future, this.snapshot()]
    this.past = this.past.slice(0, -1)
    this.restore(previous)
    this.message = '已撤销编辑'; this.retain()
    if (cancelled) this.message += ' · 待处理装备编辑已取消'
  }

  redo() {
    const cancelled = this.cancelPending('重做')
    const next = this.future.at(-1)
    if (!next) return
    this.past = [...this.past, this.snapshot()]
    this.future = this.future.slice(0, -1)
    this.restore(next)
    this.message = '已重做编辑'; this.retain()
    if (cancelled) this.message += ' · 待处理装备编辑已取消'
  }

  retain(explicit = false) {
    if (personalLibrary.bridge) {
      if (explicit) void this.savePersonal()
      else this.personalStatus = this.fit.id.startsWith('personal-') ? { key: 'personal.unsaved', params: {} } satisfies Message
        : { key: 'personal.sample', params: {} } satisfies Message
      return
    }
    if (this.fitting.share) {
      this.saveLabel = { key: 'workbenchTitle.importedDraft', params: {} } satisfies Message
      if (explicit) this.message = '导入草稿及全部便携字段仅保留于本窗口；请勿关闭，不写入存档'
      return
    }
    const saved = writeDraft(guiStorage, this.fit)
    this.saveLabel = saved ? (explicit ? { key: 'workbenchTitle.savedDraft', params: {} } satisfies Message
      : { key: 'workbenchTitle.retainedDraft', params: {} } satisfies Message)
      : { key: 'workbenchTitle.failedDraft', params: {} } satisfies Message
    if (explicit || !saved) this.message = saved ? 'GUI 草稿已保存，不会修改固定样例或个人存档' : 'GUI 草稿存储失败，请勿关闭窗口'
    if (explicit && saved && (this.fitting.input.modules.length || this.fitting.drones.length || this.fitting.cargo.length)) {
      this.message = '名称、标签和备注草稿已保存；装备及库存仅保留于本窗口 GUI，不写入存档'
    }
  }
}

export const workbench = new WorkbenchStore()
