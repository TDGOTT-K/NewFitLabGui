import { exampleFits, type LibraryFit } from '../library/model'
import { metadata, readDraft, writeDraft, type DraftStorage, type FitMetadata } from './drafts'
import type { CatalogFilter, EquipmentEditRequest } from '../catalog/types'
import { CATALOG_UNAVAILABLE } from '../catalog/adapter'

// Acquire storage lazily inside readDraft/writeDraft's try blocks: even the
// window.localStorage getter can throw when browser persistence is denied.
const guiStorage: DraftStorage = {
  getItem(key) { return localStorage.getItem(key) },
  setItem(key, value) { localStorage.setItem(key, value) },
}

class WorkbenchStore {
  fit = $state<LibraryFit>({ ...structuredClone(exampleFits[0]!), ...readDraft(guiStorage, exampleFits[0]!) })
  past = $state<FitMetadata[]>([])
  future = $state<FitMetadata[]>([])
  saveLabel = $state('草稿')
  message = $state('装配已保留，计算不可用：参考环境不连接计算引擎，也不修改存档')
  catalogFilter = $state<CatalogFilter>(null)
  equipmentRequest = $state<EquipmentEditRequest | null>(null)
  equipmentDrag = $state<number | null>(null)

  dropEquipment(event: DragEvent) {
    const typeId = this.equipmentDrag
    if (typeId === null || event.dataTransfer?.getData('application/x-newfitlab-catalog-type') !== String(typeId)) return
    event.preventDefault()
    this.requestEquipmentEdit({ typeId, gesture: 'drag', target: this.catalogFilter })
    this.equipmentDrag = null
  }

  requestEquipmentEdit(request: EquipmentEditRequest) {
    // A gesture is an intent, not a successful installation. Slot/state ownership
    // stays here; no slot guessing, compatibility formulas or engine calls in views.
    this.equipmentRequest = { ...request, target: request.target ? structuredClone($state.snapshot(request.target)) : null }
    this.message = `装备编辑请求 · ${request.typeId} · ${CATALOG_UNAVAILABLE}；装配未修改`
  }

  open(source: LibraryFit) {
    this.catalogFilter = null; this.equipmentRequest = null; this.equipmentDrag = null
    if (this.fit.id !== source.id) {
      this.fit = { ...structuredClone(source), ...readDraft(guiStorage, source) }
      this.past = []; this.future = []
    }
    this.retain()
  }

  edit(next: FitMetadata, message: string) {
    if (JSON.stringify(metadata(this.fit)) === JSON.stringify(next)) return
    this.past = [...this.past.slice(-99), metadata(this.fit)]
    this.future = []
    this.fit = { ...this.fit, ...metadata(next) }
    this.message = message
    this.retain()
  }

  undo() {
    const previous = this.past.at(-1)
    if (!previous) return
    this.future = [...this.future, metadata(this.fit)]
    this.past = this.past.slice(0, -1)
    this.fit = { ...this.fit, ...metadata(previous) }
    this.message = '已撤销编辑'; this.retain()
  }

  redo() {
    const next = this.future.at(-1)
    if (!next) return
    this.past = [...this.past, metadata(this.fit)]
    this.future = this.future.slice(0, -1)
    this.fit = { ...this.fit, ...metadata(next) }
    this.message = '已重做编辑'; this.retain()
  }

  retain(explicit = false) {
    const saved = writeDraft(guiStorage, this.fit)
    this.saveLabel = saved ? (explicit ? '草稿已保存 · 仅存于本机 GUI' : '草稿已保留 · 独立 GUI 本机草稿') : '草稿存储失败 · 编辑仍保留在此窗口'
    if (explicit || !saved) this.message = saved ? 'GUI 草稿已保存，不会修改固定样例或个人存档' : 'GUI 草稿存储失败，请勿关闭窗口'
  }
}

export const workbench = new WorkbenchStore()
