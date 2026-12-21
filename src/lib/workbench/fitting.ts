import type { CatalogClient, CatalogFilter } from '../catalog/types'
import type { FitDrone, FitInput, FitModule, ModuleState, Rack } from '../engine/types'
import type { PortableFit } from '../share/types'
import type { Message } from '../i18n/keyed/messages'
import type { AppliedPlan } from '../loadouts/model'

export const droneGroupSize = 5
export interface CargoEntry { typeId: number; count: number }
/** GUI inventories project into the complete Host request at evaluation time. */
export interface FittingState {
  input: Omit<FitInput, 'drones' | 'cargo'>
  drones: FitDrone[]
  cargo: CargoEntry[]
  /** GUI-local provenance for the committed implant and booster arrays. */
  appliedPlan?: AppliedPlan
  /** Immutable portable import snapshot, including fields not expressible by fit-eval-v1. */
  share?: PortableFit
  cargoForm?: 'absent' | 'null'
}
export const emptyFitting = (hullTypeId: number): FittingState => ({
  input: { hullTypeId, modules: [], implants: [], boosters: [], skills: { levels: {}, defaultLevel: 0 } },
  drones: [], cargo: [],
})
export const engineInput = (state: FittingState): FitInput => structuredClone({ ...state.input, drones: state.drones,
  ...(state.cargoForm === 'absent' || state.share && state.share.cargo === undefined ? {} :
    { cargo: state.cargoForm === 'null' ? null : state.cargo.map(entry => ({ typeId: entry.typeId, quantity: entry.count })) }) })
export function fittingFromInput(request: FitInput): FittingState {
  const { drones, cargo, ...input } = structuredClone(request)
  return { input, drones, cargo: cargo?.map(c => ({ typeId: c.typeId, count: c.quantity })) ?? [],
    ...(cargo === undefined ? { cargoForm: 'absent' as const } : cargo === null ? { cargoForm: 'null' as const } : {}) }
}
/** Preserve native rows verbatim until their own quantity changes. Only a
 * positional inventory needs renumbering; sparse Host paths are identities. */
function newDroneIndex(rows: FitDrone[]) {
  const used = new Set(rows.map(row => row.index))
  let index = rows.length
  return () => {
    while (used.has(index)) index++
    return index++
  }
}

export function resizeDrone(rows: FitDrone[], position: number, count: number, active?: number) {
  const entry = rows[position]!
  if (entry.count === count && count > 0) {
    if (active !== undefined) entry.active = active
    return
  }
  // library-v1 accepts up to 10,000 rows. Don't create an unsaveable draft.
  if (rows.length - 1 + Math.ceil(count / droneGroupSize) > 10000) return false
  const positional = rows.every((row, i) => row.index === i)
  const allocate = newDroneIndex(rows)
  const groups: FitDrone[] = []
  let deployed = active ?? entry.active
  while (count > 0) {
    const size = Math.min(count, droneGroupSize)
    const group = { ...entry, index: groups.length ? allocate() : entry.index, count: size }
    if (deployed !== undefined) {
      group.active = Math.min(deployed, size)
      deployed -= group.active
    }
    groups.push(group)
    count -= size
  }
  rows.splice(position, 1, ...groups)
  if (positional) rows.forEach((row, i) => { row.index = i })
}

export type EditTarget = { rack: Rack; index: number; ammo?: boolean } | { bay: 'drone' | 'cargo' }
export class FittingUnavailable extends Error {
  readonly diagnostic: Message
  constructor(diagnostic: Message) { super(diagnostic.key); this.diagnostic = diagnostic }
}
const fail = (diagnostic: Message): never => { throw new FittingUnavailable(diagnostic) }
const missing: Message = { key: 'fitting.catalogUnavailable', params: {} } satisfies Message

/** Prepare an edit against one immutable GUI snapshot; never infer compatibility from names/paths. */
export async function install(state: FittingState, client: CatalogClient, typeId: number, target: EditTarget | null): Promise<FittingState> {
  const item = await client.type(typeId)
  if (item.status !== 'available') return fail(missing)
  const next = structuredClone(state)
  if (target && 'bay' in target) {
    if (target.bay === 'drone') {
      const kind = await client.inventory?.(typeId)
      if (kind?.status !== 'available') return fail(missing)
      if (kind.value !== 'drone') return fail({ key: 'fitting.notDrone', params: {} } satisfies Message)
      // Five groups the draft for display. It says nothing about deployment limits.
      const entry = next.drones.find(entry => entry.typeId === typeId && entry.count > 0 && entry.count < droneGroupSize)
      if (entry) entry.count++
      else {
        if (next.drones.length >= 10000 || next.drones.some(row => row.typeId === typeId && row.count >= 100000))
          return fail({ key: 'fitting.inventoryLimit', params: {} } satisfies Message)
        next.drones.push({ typeId, index: newDroneIndex(next.drones)(), count: 1, active: 0 })
      }
    } else {
      delete next.cargoForm
      // Cargo is GUI inventory, not installation: any catalog-resolved item may be carried.
      const entry = next.cargo.find(entry => entry.typeId === typeId)
      if (entry) { if (entry.count >= 100000) return fail({ key: 'fitting.inventoryLimit', params: {} } satisfies Message); entry.count++ }
      else next.cargo.push({ typeId, count: 1 })
    }
    return next
  }
  if (target?.ammo) {
    const module = next.input.modules.find(m => m.rack === target.rack && m.index === target.index)
    if (!module) return fail({ key: 'fitting.emptyAmmo', params: {} } satisfies Message)
    const charges = await client.charges(module.typeId)
    if (charges.status !== 'available') return fail(missing)
    if (!charges.value.includes(typeId)) return fail({ key: 'fitting.incompatibleAmmo', params: {} } satisfies Message)
    module.chargeTypeId = typeId
    return next
  }
  const rack = await client.rack(typeId)
  if (rack.status !== 'available') return fail(missing)
  if (target && target.rack !== rack.value) return fail({ key: 'fitting.rackMismatch', params: {} } satisfies Message)
  const layout = await client.layout?.(state.input.hullTypeId)
  if (layout?.status !== 'available' || layout.value.source !== 'engine') return fail(missing)
  const count = layout.value.racks[rack.value]
  if (count === null) return fail(missing)
  if (rack.value === 'sub' && layout.value.unsupported?.includes('subsystem.contributions')) return fail(missing)
  const index = target?.index ?? Array.from({ length: count }, (_, i) => i).find(i =>
    !next.input.modules.some(m => m.rack === rack.value && m.index === i))
  if (index === undefined || !Number.isInteger(index) || index < 0 || index >= count) return fail({ key: 'fitting.noSlot', params: {} } satisfies Message)
  if (next.input.modules.some(m => m.rack === rack.value && m.index === index)) return fail({ key: 'fitting.occupied', params: {} } satisfies Message)
  const states = await client.states?.(typeId)
  if (states?.status !== 'available' || !states.value.length) return fail(missing)
  next.input.modules.push({ rack: rack.value, index, typeId, state: states.value.includes('online') ? 'online' : states.value[0]! })
  return next
}

export function remove(state: FittingState, target: EditTarget): FittingState {
  const next = structuredClone(state)
  if ('bay' in target) return next
  if (target.ammo) {
    const module = next.input.modules.find(m => m.rack === target.rack && m.index === target.index)
    if (module) delete module.chargeTypeId
  } else next.input.modules = next.input.modules.filter(m => m.rack !== target.rack || m.index !== target.index)
  return next
}
export async function changeState(state: FittingState, client: CatalogClient, module: FitModule, value: ModuleState): Promise<FittingState> {
  const states = await (client.acceptedStates?.(module.typeId) ?? client.states?.(module.typeId))
  if (states?.status !== 'available') return fail(missing)
  if (!states.value.includes(value)) return fail({ key: 'fitting.unsupportedState', params: {} } satisfies Message)
  const next = structuredClone(state)
  const current = next.input.modules.find(m => m.rack === module.rack && m.index === module.index && m.typeId === module.typeId)
  if (current) current.state = value
  return next
}
/** Rack actions use declared presentation capabilities, not the potentially
 * broader wire admission. Prepare the whole eligible subset before committing. */
export async function changeRackState(state: FittingState, client: CatalogClient, rack: Rack, value: ModuleState): Promise<FittingState> {
  let next = structuredClone(state)
  if (!['high', 'med', 'low'].includes(rack)) return next
  const capabilities = new Map<number, ModuleState[]>()
  const affected: FitModule[] = []
  for (const module of state.input.modules.filter(module => module.rack === rack && module.state !== value)) {
    if (!capabilities.has(module.typeId)) {
      const declared = await client.states?.(module.typeId)
      // An unknown capability is not an explicit declaration of ineligibility.
      if (declared?.status !== 'available') return fail(missing)
      capabilities.set(module.typeId, declared.value)
    }
    if (capabilities.get(module.typeId)!.includes(value)) affected.push(module)
  }
  for (const module of affected) next = await changeState(next, client, module, value)
  return next
}
export function filterTarget(filter: CatalogFilter, selected: EditTarget | null): EditTarget | null {
  if (filter && 'bay' in filter) return filter
  if (filter && 'rack' in filter && filter.rack !== undefined && filter.index !== undefined) {
    return { rack: filter.rack, index: filter.index, ammo: 'moduleTypeId' in filter }
  }
  return filter && 'moduleTypeId' in filter ? null : selected
}
