import { Reader, invalid, uint } from './binary'
import { t } from '../i18n/keyed/messages'
import type { ModuleState, Rack } from '../engine/types'
import type { ItemPlan, Mutation, PortableFit, ShareFighter, ShareSlot } from './types'

export const racks: Rack[] = ['high', 'med', 'low', 'rig', 'sub']
export const states: (ModuleState | null)[] = [null, 'offline', 'online', 'active', 'overload']
const wireRacks = ['high', 'mid', 'low', 'rig', 'subsystem']
const wireStates = [null, 'Offline', 'Online', 'Active', 'Overload']
// Frozen legacy projection/model constant, NOT UI copy. Never use the selected
// locale here: changing this name would rewrite preserved EVF3 portable inputs.
const legacyPlanName = t('zh-CN', 'share.legacyPlanName')
export const record = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return invalid()
  return v as Record<string, unknown>
}
export const list = (v: unknown, max: number): unknown[] => { if (!Array.isArray(v) || v.length > max) return invalid(); return v }
export function text(v: unknown, max: number, nonempty = false): string {
  if (typeof v !== 'string' || v.length > max || nonempty && !v.trim() || new TextDecoder().decode(new TextEncoder().encode(v)) !== v) return invalid()
  return v
}
const id = (v: unknown): number => { const n = uint(v); if (!n) invalid(); return n }
const finite = (v: unknown): number => { if (typeof v !== 'number' || !Number.isFinite(v)) return invalid(); return v }
const enumValue = <T>(values: readonly T[], n: number): T => { if (n < 0 || n >= values.length) return invalid(); return values[n]! }
function position(key: unknown): { rack: Rack; index: number } {
  if (typeof key !== 'string') return invalid()
  const m = /^(high|mid|low|rig|subsystem)-(\d{1,3})$/.exec(key)
  if (!m) return invalid()
  return { rack: racks[wireRacks.indexOf(m[1]!)]!, index: +m[2]! }
}
const ref = (r: Reader) => ({ rack: enumValue(racks, r.bits(3)), index: r.u(999) })
function readSet(r: Reader, max = 32): number[] {
  const n = r.u(max), values: number[] = []; let previous = 0
  for (let i = 0; i < n; i++) { const d = r.u(); if (i && !d) invalid(); previous = uint(previous + d); values.push(previous) }
  return values
}
function readMutation(r: Reader): Mutation {
  const mask = r.bits(3), m: Mutation = { attributes: {} }
  if (mask & 1) m.baseTypeId = id(r.u())
  if (mask & 2) m.mutaplasmidTypeId = id(r.u())
  if (mask & 4) m.ruleVersion = enumValue(['native-mutated-instance-v2'], r.u())
  const n = r.u(128); if (!n) invalid(); let attr = 0
  for (let i = 0; i < n; i++) { const d = r.u(); if (i && !d) invalid(); attr = uint(attr + d); m.attributes[attr] = r.num() }
  return m
}
function readPlan(r: Reader): ItemPlan {
  const p: ItemPlan = { name: text(r.text(80), 80, true), implants: [], boosters: [] }
  for (const kind of ['implants', 'boosters'] as const) {
    const n = r.u(32), occupied = new Set<number>()
    for (let i = 0; i < n; i++) {
      const typeId = id(r.u()), slot = id(r.u(kind === 'implants' ? 10 : 1000))
      if (occupied.has(slot)) invalid(); occupied.add(slot)
      if (kind === 'implants') p.implants.push({ typeId, slot })
      else p.boosters.push({ typeId, slot, enabledSideEffects: readSet(r) })
    }
  }
  r.align(); return p
}
export function unpackV4(raw: Uint8Array): PortableFit {
  const r = new Reader(raw), fingerprint = [...r.raw(32)].map(x => x.toString(16).padStart(2, '0')).join(''), mask = r.u(511)
  const f: PortableFit = { format: 'EVF4', hullTypeId: id(r.u()), name: text(r.text(120), 120, true), tags: [], notes: '', pilot: '', slots: [], drones: [], sourceFingerprint: fingerprint }
  if (mask & 1) { f.notes = r.text(4000); r.align() }
  if (mask & 2) {
    for (const rack of racks) {
      const length = r.u(1000), present: number[] = []
      for (let i = 0; i < length; i++) if (r.bits(1)) present.push(i)
      if (f.slots.length + present.length > 100) invalid()
      for (const index of present) {
        const item = r.bits(1), ammo = r.bits(1), state = enumValue(states, r.bits(3)), loaded = r.bits(1), mutation = r.bits(1)
        const s: ShareSlot = { rack, index, typeId: item ? id(r.u()) : null, chargeTypeId: ammo ? id(r.u()) : null, state }
        if (loaded) s.loadedCharges = r.u()
        if (mutation) s.mutation = readMutation(r)
        f.slots.push(s)
      }
    }
    r.align()
  }
  if (mask & 4) {
    const n = r.u(200)
    for (let i = 0; i < n; i++) {
      const d = { typeId: id(r.u()), count: id(r.u(100000)), active: r.u(100000) }
      if (d.active > d.count) invalid()
      f.drones.push(r.bits(1) ? { ...d, mutation: readMutation(r) } : d)
    }
    r.align()
  }
  if (mask & 8) { f.cargo = []; const n = r.u(200); for (let i = 0; i < n; i++) f.cargo.push({ typeId: id(r.u()), count: id(r.u(100000)) }); r.align() }
  if (mask & 16) {
    f.crystals = []; const n = r.u(200)
    for (let i = 0; i < n; i++) {
      const x: NonNullable<PortableFit['crystals']>[number] = { typeId: id(r.u()), damage: r.num() }
      if (x.damage < 0 || x.damage > 1) invalid()
      if (r.bits(1)) { x.module = ref(r); if (!f.slots.some(s => s.rack === x.module!.rack && s.index === x.module!.index)) invalid() }
      f.crystals.push(x)
    }
    r.align()
  }
  if (mask & 32) {
    f.fighters = { tubes: [], reserve: [] }
    for (const location of ['tubes', 'reserve'] as const) {
      const n = r.u(200), present = Array.from({ length: n }, () => r.bits(1))
      f.fighters[location] = present.map(yes => {
        if (!yes) return null
        const x: ShareFighter = { typeId: id(r.u()), quantity: id(r.u(12)), excludedAbilities: [], includedSecondaryAbilities: [] }, active = r.bits(2)
        if (active === 3) invalid(); if (active) x.active = active === 2
        x.excludedAbilities = readSet(r, 16); x.includedSecondaryAbilities = readSet(r, 16); return x
      })
    }
    if ([...f.fighters.tubes, ...f.fighters.reserve].filter(Boolean).length > 200) invalid()
    r.align()
  }
  if (mask & 64) f.plan = readPlan(r)
  if (mask & 128) {
    const flags = r.bits(5), o: NonNullable<PortableFit['options']> = {}
    if (flags & 1) o.outputMetric = enumValue(['nominalCycleDps', 'loadedCycleDps'] as const, r.bits(1))
    if (flags & 2) o.defenseMode = enumValue(['hp', 'ehp', 'targeted'] as const, r.bits(2))
    if (flags & 4) { o.capacitorHorizon = r.num(); if (o.capacitorHorizon <= 0) invalid() }
    if (flags & 8) { o.damageProfile = Array.from({ length: 4 }, () => r.num()); if (o.damageProfile.some(x => x < 0)) invalid() }
    if (flags & 16) o.tacticalModeTypeId = r.bits(1) ? id(r.u()) : null
    f.options = o; r.align()
  }
  if (mask & 256) {
    const n = r.u(100), seen = new Set<ShareSlot>()
    for (let i = 0; i < n; i++) { const p = ref(r), s = f.slots.find(s => s.rack === p.rack && s.index === p.index); if (!s || seen.has(s)) return invalid(); seen.add(s); s.abyssalName = r.text(120) }
    r.align()
  }
  r.end(); return f
}
/** EVF2 uses byte-aligned LEB128; old readers accepted non-shortest integers. */
export function unpackV2(raw: Uint8Array): unknown {
  const r = new Reader(raw, false)
  const p = { v: 1, ship: r.u(), name: r.text(120), notes: r.text(4000), pilot: r.text(200), tags: [] as string[], slots: [] as unknown[][], drones: [] as number[][], cargo: [] as number[][], skills: [] as number[][] }
  for (let n = r.u(100); n; n--) p.tags.push(r.text(120))
  for (let n = r.u(100); n; n--) {
    const bits = r.u(), rack = bits & 7, st = bits >> 3
    p.slots.push([enumValue(wireRacks, rack) + '-' + r.u(999), r.u() || null, r.u() || null, enumValue(wireStates, st)])
  }
  for (const key of ['drones', 'cargo'] as const) for (let n = r.u(200); n; n--) { const row = [r.u(), r.u()]; if (key === 'drones') row.push(r.u()); p[key].push(row) }
  const groups = new Set<number>()
  for (let n = r.u(6); n; n--) {
    const level = r.u(5); if (groups.has(level)) invalid(); groups.add(level); let skill = 0
    for (let k = r.u(2000); k; k--) { skill = uint(skill + r.u()); if (p.skills.length >= 2000) invalid(); p.skills.push([skill, level]) }
  }
  r.end(); return p
}
function levels(rows: unknown): Record<number, number> {
  const out: Record<number, number> = {}
  for (const v of list(rows, 2000)) { const row = list(v, 2); if (row.length !== 2) invalid(); const skill = id(row[0]); if (Object.hasOwn(out, skill)) invalid(); out[skill] = uint(row[1], 5) }
  return out
}
export function projectLegacy(value: unknown, format: 'EVFL1' | 'EVF2' | 'EVF3'): PortableFit {
  const p = record(value); if (p.v !== 1) invalid()
  const f: PortableFit = { format, hullTypeId: id(p.ship), name: text(p.name, 120, true), notes: text(p.notes, 4000), pilot: text(p.pilot, 200), tags: list(p.tags, 100).map(v => text(v, 120)), slots: [], drones: [], cargo: [] }
  const seen = new Set<string>()
  for (const v of list(p.slots, 100)) {
    const row = list(v, 4); if (row.length < 3) invalid()
    const pos = position(row[0]), key = pos.rack + ':' + pos.index
    if (seen.has(key)) invalid(); seen.add(key)
    const state = row[3] ?? null, st = wireStates.indexOf(state as typeof wireStates[number]); if (st < 0) invalid()
    f.slots.push({ ...pos, typeId: row[1] === null ? null : id(row[1]), chargeTypeId: row[2] === null ? null : id(row[2]), state: states[st]! })
  }
  for (const key of ['drones', 'cargo'] as const) for (const v of list(p[key], 200)) {
    const row = list(v, key === 'drones' ? 3 : 2); if (row.length < 2) invalid()
    const typeId = id(row[0]), count = id(uint(row[1], 100000)), active = uint(row[2] ?? 0, count)
    if (key === 'drones') f.drones.push({ typeId, count, active }); else f.cargo!.push({ typeId, count })
  }
  if (p.skillGroups !== undefined) {
    const rows: number[][] = [], seenGroups = new Set<number>()
    for (const v of list(p.skillGroups, 6)) {
      const group = list(v, 2); if (group.length !== 2) invalid()
      const level = uint(group[0], 5); if (seenGroups.has(level)) invalid(); seenGroups.add(level); let skill = 0
      for (const d of list(group[1], 2000)) { skill = uint(skill + uint(d)); if (rows.length >= 2000) invalid(); rows.push([skill, level]) }
    }
    f.levels = levels(rows)
  } else f.levels = levels(p.skills)
  return f
}
function projectMutation(value: unknown): Mutation {
  const v = record(value), attributes = record(v.attributes), entries = Object.entries(attributes)
  if (!entries.length || entries.length > 128) invalid()
  const out: Mutation = { attributes: {} }
  for (const [key, val] of entries) { if (!/^\d+$/.test(key) || Object.hasOwn(out.attributes, +key)) invalid(); out.attributes[uint(+key)] = finite(val) }
  if (v.baseTypeId !== undefined) out.baseTypeId = id(v.baseTypeId)
  if (v.mutaplasmidTypeId !== undefined) out.mutaplasmidTypeId = id(v.mutaplasmidTypeId)
  if (v.ruleVersion !== undefined) out.ruleVersion = text(v.ruleVersion, 120, true)
  return out
}
const idSet = (v: unknown, max = 32): number[] => { const ids = list(v, max).map(x => uint(x)); if (new Set(ids).size !== ids.length) invalid(); return ids }
export function applyV3(f: PortableFit, value: unknown): PortableFit {
  const e = record(value), slots = list(e.slots, 100), drones = list(e.drones, 200), cargo = list(e.cargo, 200)
  if (slots.length !== f.slots.length || drones.length !== f.drones.length || cargo.length !== f.cargo!.length) invalid()
  for (let i = 0; i < slots.length; i++) {
    const v = record(slots[i]), pos = position(v.key), s = f.slots[i]!
    if (pos.rack !== s.rack || pos.index !== s.index) invalid()
    if (v.loadedCharges !== undefined) s.loadedCharges = uint(v.loadedCharges)
    if (v.abyssalName !== undefined) s.abyssalName = text(v.abyssalName, 120)
    if (v.mutation !== undefined) s.mutation = projectMutation(v.mutation)
  }
  drones.forEach((v, i) => { const d = record(v); if (d.mutation !== undefined) f.drones[i]!.mutation = projectMutation(d.mutation) })
  cargo.forEach(record) // Validate extension structure, discard all local IDs.
  if (typeof e.cargoDeclared !== 'boolean') invalid()
  if (!e.cargoDeclared) delete f.cargo
  if (e.crystals !== undefined) f.crystals = list(e.crystals, 200).map(v => {
    const c = record(v), damage = finite(c.damage); if (damage < 0 || damage > 1) invalid()
    const module = c.moduleId === undefined ? undefined : position(c.moduleId)
    if (module && !f.slots.some(s => s.rack === module.rack && s.index === module.index)) invalid()
    return { typeId: id(c.typeId), damage, ...(module ? { module } : {}) }
  })
  if (e.fighterLoadout !== undefined) {
    const loadout = record(e.fighterLoadout), parse = (v: unknown): (ShareFighter | null)[] => list(v, 200).map(v => {
      if (v === null) return null
      const s = record(v); if (s.active !== undefined && typeof s.active !== 'boolean') invalid()
      return { typeId: id(s.typeId), quantity: id(uint(s.quantity, 12)), ...(s.active === undefined ? {} : { active: s.active as boolean }), excludedAbilities: idSet(s.excludedAbilities ?? [], 16), includedSecondaryAbilities: idSet(s.includedSecondaryAbilities ?? [], 16) }
    })
    f.fighters = { tubes: parse(loadout.tubes), reserve: parse(loadout.reserve) }
    if ([...f.fighters.tubes, ...f.fighters.reserve].filter(Boolean).length > 200) invalid()
  }
  if (e.loadoutPlan !== undefined || e.implantPlan !== undefined) {
    const p = e.loadoutPlan !== undefined ? record(e.loadoutPlan) : { name: legacyPlanName, implants: e.implantPlan, boosters: [] }
    const occupied = { implants: new Set<number>(), boosters: new Set<number>() }
    const items = (kind: 'implants' | 'boosters') => list(p[kind] ?? [], 32).map(v => {
      const x = record(v), slot = id(uint(x.slot, kind === 'implants' ? 10 : 1000)); if (occupied[kind].has(slot)) invalid(); occupied[kind].add(slot)
      return { typeId: id(x.typeId), slot, enabledSideEffects: kind === 'boosters' ? idSet(x.enabledSideEffects ?? []) : [] }
    })
    f.plan = { name: text(p.name || legacyPlanName, 80, true), implants: items('implants').map(({ typeId, slot }) => ({ typeId, slot })), boosters: items('boosters') }
    if (p.pilot !== undefined) { const pilot = record(p.pilot); f.plan.pilot = { name: text(pilot.name ?? '', 200), levels: levels(list(pilot.skills, 2000).map(v => { const s = record(v); return [s.skillTypeId, s.level] })) } }
  }
  const o: NonNullable<PortableFit['options']> = {}
  if (e.outputMetric !== undefined) { if (!['nominalCycleDps', 'loadedCycleDps'].includes(e.outputMetric as string)) invalid(); o.outputMetric = e.outputMetric as typeof o.outputMetric }
  if (e.defenseMode !== undefined) { if (!['hp', 'ehp', 'targeted'].includes(e.defenseMode as string)) invalid(); o.defenseMode = e.defenseMode as typeof o.defenseMode }
  if (e.capacitorHorizon !== undefined) { o.capacitorHorizon = finite(e.capacitorHorizon); if (o.capacitorHorizon <= 0) invalid() }
  if (e.damageProfile !== undefined) { o.damageProfile = list(e.damageProfile, 4).map(finite); if (o.damageProfile.length !== 4 || o.damageProfile.some(v => v < 0)) invalid() }
  if (e.tacticalModeTypeId !== undefined) o.tacticalModeTypeId = e.tacticalModeTypeId === null ? null : id(e.tacticalModeTypeId)
  if (Object.keys(o).length) f.options = o
  // nativeFitId/sourceBinding/cargo/crystal/fighter IDs and all unknown fields are intentionally never copied.
  return f
}
