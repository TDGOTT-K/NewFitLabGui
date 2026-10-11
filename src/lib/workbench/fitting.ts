import type { CatalogClient, CatalogFilter } from '../catalog/types'
import type { FitDrone, FitInput, FitModule, ModuleState, Rack } from '../engine/types'
import type { PortableFit } from '../share/types'

export interface CargoEntry { typeId: number; count: number }
/** GUI inventories project into the complete Host request at evaluation time. */
export interface FittingState {
  input: Omit<FitInput, 'drones' | 'cargo'>
  drones: FitDrone[]
  cargo: CargoEntry[]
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
export type EditTarget = { rack: Rack; index: number; ammo?: boolean } | { bay: 'drone' | 'cargo' }
export class FittingUnavailable extends Error {}
const fail = (message: string): never => { throw new FittingUnavailable(message) }
const missing = '目录能力不可用；装配未修改'

/** Prepare an edit against one immutable GUI snapshot; never infer compatibility from names/paths. */
export async function install(state: FittingState, client: CatalogClient, typeId: number, target: EditTarget | null): Promise<FittingState> {
  const item = await client.type(typeId)
  if (item.status !== 'available') return fail(item.reason)
  const next = structuredClone(state)
  if (target && 'bay' in target) {
    if (target.bay === 'drone') {
      const kind = await client.inventory?.(typeId)
      if (kind?.status !== 'available') return fail(missing)
      if (kind.value !== 'drone') return fail('此物品不是目录声明的无人机')
      const entry = next.drones.find(entry => entry.typeId === typeId)
      if (entry) { if (entry.count >= 100000) return fail('GUI 库存数量达到上限'); entry.count++ }
      else next.drones.push({ typeId, index: next.drones.length, count: 1, active: 0 })
    } else {
      delete next.cargoForm
      // Cargo is GUI inventory, not installation: any catalog-resolved item may be carried.
      const entry = next.cargo.find(entry => entry.typeId === typeId)
      if (entry) { if (entry.count >= 100000) return fail('GUI 库存数量达到上限'); entry.count++ }
      else next.cargo.push({ typeId, count: 1 })
    }
    return next
  }
  if (target?.ammo) {
    const module = next.input.modules.find(m => m.rack === target.rack && m.index === target.index)
    if (!module) return fail('空槽没有可关联弹药的装备')
    const charges = await client.charges(module.typeId)
    if (charges.status !== 'available') return fail(charges.reason)
    if (!charges.value.includes(typeId)) return fail('目录未声明此弹药与装备兼容')
    module.chargeTypeId = typeId
    return next
  }
  const rack = await client.rack(typeId)
  if (rack.status !== 'available') return fail(rack.reason)
  if (target && target.rack !== rack.value) return fail('目录声明的安装槽位不匹配')
  const layout = await client.layout?.(state.input.hullTypeId)
  if (layout?.status !== 'available' || layout.value.source !== 'engine') return fail(missing)
  const count = layout.value.racks[rack.value]
  if (count === null) return fail(missing)
  if (rack.value === 'sub' && layout.value.unsupported?.includes('subsystem.contributions')) return fail(missing)
  const index = target?.index ?? Array.from({ length: count }, (_, i) => i).find(i =>
    !next.input.modules.some(m => m.rack === rack.value && m.index === i))
  if (index === undefined || !Number.isInteger(index) || index < 0 || index >= count) return fail('没有可用的目录槽位')
  if (next.input.modules.some(m => m.rack === rack.value && m.index === index)) return fail('槽位已占用，请先卸载装备')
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
  if (!states.value.includes(value)) return fail('目录未声明此装备支持该状态')
  const next = structuredClone(state)
  const current = next.input.modules.find(m => m.rack === module.rack && m.index === module.index && m.typeId === module.typeId)
  if (current) current.state = value
  return next
}
export function filterTarget(filter: CatalogFilter, selected: EditTarget | null): EditTarget | null {
  if (filter && 'bay' in filter) return filter
  if (filter && 'rack' in filter && filter.rack !== undefined && filter.index !== undefined) {
    return { rack: filter.rack, index: filter.index, ammo: 'moduleTypeId' in filter }
  }
  return filter && 'moduleTypeId' in filter ? null : selected
}
