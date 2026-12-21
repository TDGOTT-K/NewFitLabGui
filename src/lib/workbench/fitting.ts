import type { CatalogClient, CatalogFilter } from '../catalog/types'
import type { FitDrone, FitInput, FitModule, ModuleState, Rack } from '../engine/types'
import type { PortableFit } from '../share/types'
import type { Message } from '../i18n/keyed/messages'
import type { AppliedPlan } from '../loadouts/model'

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
export type SlotTarget = { rack: Rack; index: number; ammo?: boolean }
export type EditTarget = SlotTarget | { bay: 'drone' | 'cargo' }
export class FittingUnavailable extends Error {
  readonly diagnostic: Message
  constructor(diagnostic: Message) { super(diagnostic.key); this.diagnostic = diagnostic }
}
const fail = (diagnostic: Message): never => { throw new FittingUnavailable(diagnostic) }
const missing: Message = { key: 'fitting.catalogUnavailable', params: {} } satisfies Message

const incompatible: Message = { key: 'fitting.incompatibleAmmo', params: {} }
const mismatch: Message = { key: 'fitting.rackMismatch', params: {} }
const noSlot: Message = { key: 'fitting.noSlot', params: {} }

/** Only the editable basic request has a lossless equipment edit path. In
 * particular, never copy just the type from a richer installed payload. */
function checkEditable(state: FittingState) {
  if (state.share) fail({ key: 'fitting.importImmutable', params: {} })
  const seen = new Set<string>()
  if (Object.keys(state).some(k => !['input', 'drones', 'cargo', 'cargoForm', 'appliedPlan'].includes(k)) ||
    Object.keys(state.input).some(k => !['hullTypeId', 'modules', 'implants', 'boosters', 'skills'].includes(k)) ||
    state.input.modules.some(module => {
      const key = module.rack + ':' + module.index
      if (seen.has(key)) return true
      seen.add(key)
      if (module.chargeTypeId != null && !Number.isSafeInteger(module.chargeTypeId)) return true
      return Object.keys(module).some(k => !['rack', 'index', 'typeId', 'state', 'chargeTypeId'].includes(k))
    })) fail({ key: 'fitting.transferUnavailable', params: {} })
}

export function moduleAt(state: FittingState, target: SlotTarget) {
  return state.input.modules.find(m => m.rack === target.rack && m.index === target.index)
}
async function resolved(client: CatalogClient, typeId: number) {
  const item = await client.type(typeId)
  if (item.status !== 'available' || item.value.typeId !== typeId) fail(missing)
}
async function rackSize(state: FittingState, client: CatalogClient, rack: Rack) {
  const layout = await client.layout?.(state.input.hullTypeId)
  if (layout?.status !== 'available' || layout.value.source !== 'engine') return fail(missing)
  const count = layout.value.racks[rack]
  if (count === null || !Number.isSafeInteger(count) || count < 0) return fail(missing)
  return count
}
function checkIndex(index: number, count: number) {
  if (!Number.isInteger(index) || index < 0 || index >= count) fail(noSlot)
}
async function accepts(client: CatalogClient, module: FitModule, charge: number) {
  const charges = await client.charges(module.typeId)
  if (charges.status !== 'available') return fail(missing)
  return charges.value.includes(charge)
}

/** Ship loads every declared match; ordinary automatic activation chooses
 * the first in rack order, independent of the order modules were installed. */
async function loadCharges(next: FittingState, client: CatalogClient, typeId: number, target: SlotTarget | 'ship' | null, prefer: boolean) {
  const order: Rack[] = ['high', 'med', 'low', 'rig', 'sub']
  const slot = target && target !== 'ship' ? target : null
  const selected = slot && moduleAt(next, slot)
  if (slot && !selected && !prefer) return fail({ key: 'fitting.emptyAmmo', params: {} })
  const modules = [...next.input.modules].sort((a, b) => order.indexOf(a.rack) - order.indexOf(b.rack) || a.index - b.index)
  const candidates = selected ? [selected, ...(prefer ? modules.filter(m => m !== selected) : [])] : modules
  const compatible = new Map<number, boolean>()
  let loaded = false
  for (const module of candidates) {
    if (!compatible.has(module.typeId)) compatible.set(module.typeId, await accepts(client, module, typeId))
    if (!compatible.get(module.typeId)) continue
    module.chargeTypeId = typeId
    loaded = true
    if (target !== 'ship') break
  }
  if (!loaded) return fail(target ? incompatible : missing)
  return next
}

/** Prepare one immutable candidate. Only an explicit slot can replace a module. */
export async function install(state: FittingState, client: CatalogClient, typeId: number, target: EditTarget | 'ship' | null,
  prefer = false): Promise<FittingState> {
  checkEditable(state)
  await resolved(client, typeId)
  const next = structuredClone(state)
  if (target && target !== 'ship' && 'bay' in target) {
    if (target.bay === 'drone') {
      const kind = await client.inventory?.(typeId)
      if (kind?.status !== 'available') return fail(missing)
      if (kind.value !== 'drone') return fail({ key: 'fitting.notDrone', params: {} } satisfies Message)
      const entry = next.drones.find(entry => entry.typeId === typeId)
      if (entry) { if (entry.count >= 100000) return fail({ key: 'fitting.inventoryLimit', params: {} } satisfies Message); entry.count++ }
      else next.drones.push({ typeId, index: next.drones.length, count: 1, active: 0 })
    } else {
      delete next.cargoForm
      // Cargo is GUI inventory, not installation: any catalog-resolved item may be carried.
      const entry = next.cargo.find(entry => entry.typeId === typeId)
      if (entry) { if (entry.count >= 100000) return fail({ key: 'fitting.inventoryLimit', params: {} } satisfies Message); entry.count++ }
      else next.cargo.push({ typeId, count: 1 })
    }
    return next
  }
  let slot = target === 'ship' ? null : target
  if (slot?.ammo) return loadCharges(next, client, typeId, slot, prefer)
  const rack = await client.rack(typeId)
  // Absence of a rack is not proof of ammo. Only a positive catalog charge
  // declaration can admit it, including a drop on the module itself.
  if (rack.status !== 'available') return loadCharges(next, client, typeId, target, prefer)
  if (slot && slot.rack !== rack.value) {
    if (!prefer) return fail(mismatch)
    slot = null
  }
  // The basic catalog cannot certify rig size or hull subsystem candidates.
  if (rack.value === 'rig' || rack.value === 'sub') return fail(missing)
  const count = await rackSize(state, client, rack.value)
  if (prefer && slot && (slot.index < 0 || slot.index >= count)) slot = null
  const index = slot?.index ?? Array.from({ length: count }, (_, i) => i).find(i =>
    !next.input.modules.some(m => m.rack === rack.value && m.index === i))
  if (index === undefined) return fail(target === 'ship' ? { key: 'fitting.noEmptySlot', params: {} } : noSlot)
  checkIndex(index, count)
  const previous = moduleAt(next, { rack: rack.value, index })
  const states = await client.states?.(typeId)
  if (states?.status !== 'available' || !states.value.length) return fail(missing)
  let supported = states.value
  if (client.acceptedStates) {
    const accepted = await client.acceptedStates(typeId)
    if (accepted.status !== 'available') return fail(missing)
    supported = supported.filter(state => accepted.value.includes(state))
    if (!supported.length) return fail(missing)
  }
  const replacement: FitModule = { rack: rack.value, index, typeId,
    state: previous && supported.includes(previous.state) ? previous.state :
      supported.includes('online') ? 'online' : supported[0]! }
  if (previous) {
    if (previous.chargeTypeId == null || await accepts(client, replacement, previous.chargeTypeId)) {
      if ('chargeTypeId' in previous) replacement.chargeTypeId = previous.chargeTypeId
    }
    next.input.modules[next.input.modules.indexOf(previous)] = replacement
  } else next.input.modules.push(replacement)
  return next
}

/** Preserve slot coordinates and exchange the complete payloads, not type IDs. */
export async function transferInstalled(state: FittingState, client: CatalogClient, source: SlotTarget,
  target: SlotTarget | 'browser'): Promise<FittingState> {
  checkEditable(state)
  const next = structuredClone(state)
  const a = moduleAt(next, source)
  if (!a || source.ammo && a.chargeTypeId == null) return fail(noSlot)
  if (target === 'browser') return remove(state, source)
  if (source.rack === target.rack && source.index === target.index) return state
  const b = moduleAt(next, target)
  const count = await rackSize(state, client, target.rack)
  checkIndex(target.index, count)
  checkIndex(source.index, source.rack === target.rack ? count : await rackSize(state, client, source.rack))
  if (source.ammo) {
    if (!b || a.chargeTypeId == null) return fail({ key: 'fitting.emptyAmmo', params: {} })
    await resolved(client, a.chargeTypeId)
    if (b.chargeTypeId != null) await resolved(client, b.chargeTypeId)
    if (!await accepts(client, b, a.chargeTypeId) ||
      b.chargeTypeId != null && !await accepts(client, a, b.chargeTypeId)) return fail(incompatible)
    const charge = a.chargeTypeId
    if ('chargeTypeId' in b) a.chargeTypeId = b.chargeTypeId
    else delete a.chargeTypeId
    b.chargeTypeId = charge
  } else {
    if (target.ammo) return fail(incompatible)
    if (source.rack !== target.rack) return fail(mismatch)
    for (const module of b ? [a, b] : [a]) {
      await resolved(client, module.typeId)
      const rack = await client.rack(module.typeId)
      if (rack.status !== 'available') return fail(missing)
      if (rack.value !== source.rack) return fail(mismatch)
    }
    const modules = next.input.modules
    const from = modules.indexOf(a)
    a.index = target.index
    if (b) {
      b.index = source.index
      modules[modules.indexOf(b)] = a
      modules[from] = b
    }
  }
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
