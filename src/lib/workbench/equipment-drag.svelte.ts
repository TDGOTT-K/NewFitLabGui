import type { CatalogClient } from '../catalog/types'
import type { Rack } from '../engine/types'
import { moduleAt, type EditTarget, type FittingState, type SlotTarget } from './fitting'

export type DropTarget = EditTarget | 'ship' | 'browser' | null
const catalogType = 'application/x-newfitlab-catalog-type'

/** DataTransfer is readable only at drop. Use a per-gesture format for
 * protected-mode dragover; never deserialize a source from external data. */
export class EquipmentDrag {
  private readonly format = 'application/x-newfitlab-fitting-' + crypto.randomUUID()
  private racks = $state.raw<Record<number, Rack | null>>({})
  hover = $state.raw<SlotTarget | null>(null)

  constructor(data: DataTransfer, readonly typeId: number, readonly source: SlotTarget | null,
    readonly fitting: FittingState, client: CatalogClient, readonly current: () => boolean) {
    data.setData(this.format, String(typeId))
    data.effectAllowed = source ? 'move' : 'copy'
    if (!source) {
      data.setData(catalogType, String(typeId))
      data.setData('text/plain', String(typeId))
    }
    // Feedback is advisory. The edit re-reads capabilities on the queue.
    const ids = source ? source.ammo ? [] : fitting.input.modules
      .filter(m => m.rack === source.rack).map(m => m.typeId) : [typeId]
    for (const id of new Set(ids)) {
      void client.rack(id).then(result => {
        this.racks = { ...this.racks, [id]: result.status === 'available' ? result.value : null }
      }).catch(() => {})
    }
  }

  owns(data: DataTransfer | null, dropping = false) {
    return data?.types.includes(this.format) && (!dropping || data.getData(this.format) === String(this.typeId) &&
      (this.source !== null || data.getData(catalogType) === String(this.typeId)))
  }

  sameSlot(target: SlotTarget) {
    return this.source?.rack === target.rack && this.source.index === target.index
  }

  /** Unknown declarations stay neutral while the catalog is loading. */
  compatible(target: SlotTarget, charges: Record<number, number[]>): boolean | undefined {
    const module = moduleAt(this.fitting, target)
    const source = this.source
    if (this.sameSlot(target)) return undefined
    const rack = this.racks[this.typeId]
    // A missing rack capability alone doesn't establish an ammo source.
    const charge = !source && rack === null && Object.values(charges).some(ids => ids.includes(this.typeId))
    if (source?.ammo || charge || !source && target.ammo) {
      if (!module) return false
      const forward = charges[module.typeId]?.includes(this.typeId)
      if (!forward || !source || module.chargeTypeId == null) return forward
      const original = moduleAt(this.fitting, source)
      return original && charges[original.typeId]?.includes(module.chargeTypeId)
    }
    if (target.ammo || source && source.rack !== target.rack) return false
    if (rack === undefined || !source && rack === null) return undefined
    if (rack !== target.rack || !source && (rack === 'rig' || rack === 'sub')) return false
    if (!source || !module) return true
    const reverse = this.racks[module.typeId]
    return reverse === undefined ? undefined : reverse === source.rack
  }

  over(event: DragEvent, target: DropTarget, compatible?: boolean) {
    const data = event.dataTransfer
    if (!data || !this.owns(data)) return false
    event.preventDefault()
    event.stopPropagation()
    const slot = target && typeof target === 'object' && 'rack' in target ? target : null
    const allowed = compatible !== false && (this.source ? target === 'browser' ||
      slot && !this.sameSlot(slot) && (!slot.ammo || this.source.ammo) : target !== 'browser')
    data.dropEffect = allowed ? this.source ? 'move' : 'copy' : 'none'
    this.hover = allowed ? slot : null
    return !!allowed
  }
}
