import type { CatalogClient, CatalogItem } from '../catalog/types'
import type { EngineClient } from '../engine/client'
import type { FitResult } from '../engine/types'
import { engineInput, install, type EditTarget, type FittingState } from './fitting'
import { evaluateInspector, type InspectorEvaluation } from './inspector'

export type PreviewSource = 'hover' | 'drag'
interface PreviewRequest {
  typeId: number
  target: EditTarget | null
  source: PreviewSource
  fitting: FittingState
  catalog: CatalogClient
  engine: EngineClient
  ready: boolean
  isCurrent: () => boolean
}
interface PreviewState {
  typeId: number
  source: PreviewSource
  target: EditTarget | null
  phase: 'queued' | 'waiting' | 'calculating' | 'received' | 'unavailable'
  evaluation?: InspectorEvaluation
  item?: CatalogItem
  previousTypeId?: number | null
  previousItem?: CatalogItem
}

/** Detached installation evaluation, never an editable draft or undo/save source.
 * Old active app.js:197,767–854: dwell, one in-flight preview, token/version guards.
 * Cancellation suppresses publication; it does not claim to abort Host transport. */
export class EquipmentPreview {
  private state = $state.raw<PreviewState | null>(null)
  private request: PreviewRequest | null = null
  private generation = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private inFlight: Promise<void> = Promise.resolve()

  get current() { const state = this.state; return state && this.request?.isCurrent() ? state : null }
  get evaluation() { return this.current?.phase === 'received' ? this.current.evaluation : undefined }
  get result(): FitResult | null { return this.evaluation?.result ?? null }

  cancel() {
    clearTimeout(this.timer)
    this.timer = undefined
    this.generation++
    this.state = null
    this.request = null
  }

  queue(request: PreviewRequest) {
    if (this.current && this.request?.typeId === request.typeId && this.request.source === request.source &&
      JSON.stringify(this.request.target) === JSON.stringify(request.target)) return
    this.cancel()
    // Inventory and immutable portable imports do not have this installation path.
    if (request.fitting.share || request.target && 'bay' in request.target) return
    this.request = request
    const generation = this.generation
    const valid = () => generation === this.generation && request.isCurrent()
    const selectedTarget = request.target
    const selected = selectedTarget && 'rack' in selectedTarget
      ? request.fitting.input.modules.find(m => m.rack === selectedTarget.rack && m.index === selectedTarget.index) : undefined
    const state: PreviewState = { typeId: request.typeId, source: request.source, target: request.target, phase: 'queued',
      previousTypeId: request.target && 'rack' in request.target && request.target.ammo ? selected?.chargeTypeId ?? null : selected?.typeId ?? null }
    this.state = state
    this.timer = setTimeout(() => {
      this.timer = undefined
      if (!valid()) return
      if (!request.ready) { this.state = { ...state, phase: 'waiting' }; return }
      this.state = { ...state, phase: 'calculating' }
      // A cancelled old RPC still owns the serial slot until it settles. Check
      // validity again BEFORE starting metadata/RPC work for its replacement.
      this.inFlight = this.inFlight.then(async () => {
        if (!valid()) return
        try {
          const item = await request.catalog.type(request.typeId)
          if (!valid()) return
          // Explicit replacement belongs to the accepted drop, not the
          // detached preview's empty-slot installation contract.
          if (selected && selectedTarget && 'rack' in selectedTarget && !selectedTarget.ammo) {
            this.state = { ...state, phase: 'unavailable' }
            return
          }
          const candidate = await install(structuredClone(request.fitting), request.catalog, request.typeId, request.target)
          if (!valid()) return
          const module = candidate.input.modules.find(m => {
            const before = request.fitting.input.modules.find(old => old.rack === m.rack && old.index === m.index)
            return !before || JSON.stringify(before) !== JSON.stringify(m)
          })
          const target = module ? { rack: module.rack, index: module.index, ...(request.target && 'rack' in request.target && request.target.ammo ? { ammo: true } : {}) } : request.target
          const original = target && 'rack' in target ? request.fitting.input.modules.find(m => m.rack === target.rack && m.index === target.index) : undefined
          const previousTypeId = target && 'rack' in target && target.ammo ? original?.chargeTypeId : original?.typeId
          // Names are optional display metadata; missing names never erase a result.
          const previousItem = previousTypeId ? await request.catalog.type(previousTypeId).catch(() => undefined) : undefined
          const prepared = { ...state, target, previousTypeId,
            ...(item.status === 'available' ? { item: item.value } : {}),
            ...(previousItem?.status === 'available' ? { previousItem: previousItem.value } : {}) }
          if (!valid()) return
          this.state = { ...prepared, phase: 'calculating' }
          const evaluation = await evaluateInspector(request.engine, engineInput(candidate))
          if (valid()) this.state = { ...prepared, evaluation, phase: evaluation.status }
        } catch {
          if (valid()) this.state = { ...state, phase: 'unavailable' }
        }
      })
    }, request.source === 'drag' ? 100 : 150)
  }
}
