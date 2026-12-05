import type { CatalogClient, LoadoutSlot } from '../catalog/types'
import type { FitInput, SkillProfile } from '../engine/types'
import { validBoosterReceipt, type BoosterReceipt } from '../engine/booster-plan-roll'
import type { DraftStorage } from '../workbench/drafts'
import { FittingUnavailable, type FittingState } from '../workbench/fitting'
import type { Message } from '../i18n/keyed/messages'
import { copyProfile, validProfile } from '../characters/model'
import { sameDraftValue } from '../workbench/draft-values'

export interface LoadoutItem extends LoadoutSlot { typeId: number; enabledSideEffects?: number[] }
/** GUI-owned calculation input, not a roster reference or an engine admission. */
export interface PlanPilotSnapshot { name: string; profile: SkillProfile; untrained?: true }
/** Items and independent calculation inputs owned by the plan. */
export interface LoadoutPlan extends PlanItems { pilot?: PlanPilotSnapshot; boosterReceipt?: BoosterReceipt }
interface PlanItems { id: string; name: string; items: LoadoutItem[] }
export interface PlanVersion { created: number; changed: number }
export interface AppliedPlan {
  plan: PlanItems
  source?: PlanVersion
  customized: boolean
}
export interface LoadoutLibrary {
  version: 1
  revision: number
  plans: LoadoutPlan[]
  versions?: Record<string, PlanVersion>
}
export const LOADOUT_KEY = 'newfitlab.gui.loadouts.v1'
export type ReadResult = { status: 'ok'; data: LoadoutLibrary } | { status: 'corrupt' | 'unavailable' }
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const keys = (v: Record<string, unknown>, allowed: string[]) => Object.keys(v).every(key => allowed.includes(key))
const text = (v: unknown): v is string => typeof v === 'string' && !!v.trim() && v.length <= 80
const id = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0 && v <= 2147483647
export function validPlanPilot(v: unknown): v is PlanPilotSnapshot {
  return object(v) && keys(v, ['name', 'profile', 'untrained']) && text(v.name) && object(v.profile) &&
    keys(v.profile, ['defaultLevel', 'levels']) && validProfile(v.profile) &&
    (!('untrained' in v) || (v.untrained === true && v.profile.defaultLevel === 0 && !Object.keys(v.profile.levels).length))
}
export function validPlan(v: unknown): v is LoadoutPlan {
  if (!object(v) || !keys(v, ['id', 'name', 'items', 'pilot', 'boosterReceipt']) || !text(v.id) || !text(v.name) ||
    !Array.isArray(v.items) || v.items.length > 1000 || ('pilot' in v && !validPlanPilot(v.pilot)) ||
    ('boosterReceipt' in v && !validBoosterReceipt(v.boosterReceipt))) return false
  return v.items.every(i => object(i) && keys(i, ['typeId', 'kind', 'slot', 'enabledSideEffects']) && id(i.typeId) &&
    (i.kind === 'implant' || i.kind === 'booster') && id(i.slot) && i.slot <= 1000 &&
    (!('enabledSideEffects' in i) || i.kind === 'booster' && Array.isArray(i.enabledSideEffects) &&
      i.enabledSideEffects.length > 0 && i.enabledSideEffects.length <= 32 &&
      Array.from(i.enabledSideEffects).every((effect, index, ids) => id(effect) && (index === 0 || ids[index - 1] < effect)))) &&
    new Set(v.items.map(i => `${i.kind}:${i.slot}`)).size === v.items.length &&
    new Set(v.items.map(i => i.typeId)).size === v.items.length
}
function validLibrary(v: unknown): v is LoadoutLibrary {
  return object(v) && keys(v, ['version', 'revision', 'plans', 'versions']) && v.version === 1 &&
    typeof v.revision === 'number' && Number.isSafeInteger(v.revision) && v.revision >= 0 &&
    Array.isArray(v.plans) && v.plans.length <= 500 && v.plans.every(validPlan) &&
    new Set(v.plans.map(p => p.id)).size === v.plans.length &&
    validVersions(v.versions, v.plans, v.revision)
}
function validVersions(value: unknown, plans: LoadoutPlan[], revision: number): boolean {
  if (value === undefined) return true
  if (!object(value)) return false
  const ids = new Set(plans.map(plan => plan.id))
  return Object.entries(value).every(([id, version]) => ids.has(id) && validPlanVersion(version, revision))
}

export function validPlanVersion(version: unknown, revision: number): version is PlanVersion {
  return object(version) && keys(version, ['created', 'changed']) && typeof version.created === 'number' &&
    typeof version.changed === 'number' && Number.isSafeInteger(version.created) && Number.isSafeInteger(version.changed) &&
    0 <= version.created && version.created <= version.changed && version.changed <= revision
}

export function planVersion(library: LoadoutLibrary, id: string): PlanVersion {
  // Existing rows first observed without version metadata have a legacy
  // generation. The first changed write records its own version.
  return library.versions && Object.hasOwn(library.versions, id)
    ? library.versions[id]! : { created: 0, changed: 0 }
}

function samePlanItems(a: PlanItems, b: PlanItems): boolean {
  return a.id === b.id && a.name === b.name && a.items.length === b.items.length &&
    a.items.every((item, index) => {
      const other = b.items[index]!
      return item.kind === other.kind && item.slot === other.slot && item.typeId === other.typeId &&
        sameDraftValue(item.enabledSideEffects, other.enabledSideEffects)
    })
}

export function hasSelectedSideEffects(plan: Pick<LoadoutPlan, 'items'>): boolean {
  return plan.items.some(item => !!item.enabledSideEffects?.length)
}

export function appliedPlanStatus(applied: AppliedPlan | undefined, row: LoadoutPlan, version: PlanVersion) {
  if (!applied?.source || applied.plan.id !== row.id || applied.source.created !== version.created) return undefined
  if (applied.customized) return 'customized'
  if (applied.source.changed !== version.changed || !samePlanItems(applied.plan, row)) return 'updated'
  return 'current'
}
export function readPlans(storage: DraftStorage): ReadResult {
  let raw: string | null
  try { raw = storage.getItem(LOADOUT_KEY) } catch { return { status: 'unavailable' } }
  if (raw === null) return { status: 'ok', data: { version: 1, revision: 0, plans: [] } }
  try {
    const data: unknown = JSON.parse(raw)
    return validLibrary(data) ? { status: 'ok', data: structuredClone(data) } : { status: 'corrupt' }
  } catch { return { status: 'corrupt' } }
}
export function writePlans(storage: DraftStorage, current: LoadoutLibrary, plans: LoadoutPlan[]):
  { ok: true; data: LoadoutLibrary } | { ok: false; reason: 'corrupt' | 'unavailable' | 'conflict' | 'invalid' | 'write-failed' } {
  const data: LoadoutLibrary = { version: 1, revision: current.revision + 1, plans: structuredClone(plans) }
  if (!validLibrary(data)) return { ok: false, reason: 'invalid' }
  const latest = readPlans(storage)
  if (latest.status !== 'ok') return { ok: false, reason: latest.status }
  if (latest.data.revision !== current.revision) return { ok: false, reason: 'conflict' }
  const previous = new Map(latest.data.plans.map(plan => [plan.id, plan]))
  const versions = data.plans.flatMap(plan => {
    const old = previous.get(plan.id)
    if (!old) return [[plan.id, { created: data.revision, changed: data.revision }] as const]
    const version = planVersion(latest.data, plan.id)
    if (!samePlanItems(old, plan) || !sameDraftValue(old.pilot, plan.pilot) || !sameDraftValue(old.boosterReceipt, plan.boosterReceipt)) {
      return [[plan.id, { ...version, changed: data.revision }] as const]
    }
    return version.changed ? [[plan.id, version] as const] : []
  })
  if (versions.length) data.versions = Object.fromEntries(versions)
  try { storage.setItem(LOADOUT_KEY, JSON.stringify(data)); return { ok: true, data } }
  catch { return { ok: false, reason: 'write-failed' } }
}
function invalid(): never { throw new FittingUnavailable({ key: 'loadouts.invalid', params: {} } satisfies Message) }
export function withPlanPilot(plan: LoadoutPlan, pilot: PlanPilotSnapshot): LoadoutPlan {
  if (!validPlan(plan) || !validPlanPilot(pilot)) return invalid()
  return { ...structuredClone(plan), pilot: {
    name: pilot.name, profile: copyProfile(pilot.profile), ...(pilot.untrained ? { untrained: true } : {}),
  } }
}
async function resolve(client: CatalogClient, typeId: number): Promise<LoadoutItem> {
  if (!id(typeId)) return invalid()
  const result = await client.loadout?.(typeId)
  if (result?.status !== 'available' || !validPlan({ id: 'check', name: 'check', items: [{ typeId, ...result.value }] })) return invalid()
  return { typeId, ...result.value }
}
export async function installPlanItem(plan: LoadoutPlan, client: CatalogClient, typeId: number, expected?: LoadoutSlot): Promise<LoadoutPlan> {
  if (!validPlan(plan)) return invalid()
  const item = await resolve(client, typeId)
  if (expected && (expected.kind !== item.kind || expected.slot !== item.slot)) return invalid()
  const existing = plan.items.find(entry => entry.typeId === item.typeId && entry.kind === item.kind && entry.slot === item.slot)
  if (expected && existing) return plan
  const next = structuredClone(plan)
  next.items = [...next.items.filter(i => i.kind !== item.kind || i.slot !== item.slot), existing ? structuredClone(existing) : item]
  return validPlan(next) ? next : invalid()
}
export async function planFromInput(input: FitInput, client: CatalogClient, name: string): Promise<LoadoutPlan> {
  const items: LoadoutItem[] = []
  for (const kind of ['implant', 'booster'] as const) {
    for (const typeId of input[kind === 'implant' ? 'implants' : 'boosters']) {
      const item = await resolve(client, typeId)
      if (item.kind !== kind) return invalid()
      items.push(item)
    }
  }
  const plan = { id: crypto.randomUUID(), name, items }
  if (!validPlan(plan)) return invalid()
  return plan
}
export async function applyPlan(current: FittingState, plan: LoadoutPlan, client: CatalogClient): Promise<FittingState> {
  if (current.share || !validPlan(plan)) return invalid()
  if (hasSelectedSideEffects(plan)) {
    throw new FittingUnavailable({ key: 'loadouts.effectsFittingUnsupported', params: {} } satisfies Message)
  }
  for (const declared of plan.items) {
    const actual = await resolve(client, declared.typeId)
    if (actual.kind !== declared.kind || actual.slot !== declared.slot) return invalid()
  }
  const next = structuredClone(current)
  // This action applies item IDs only. Calculation input stays with its plan;
  // it must never replace the separately owned fitting pilot/skill snapshot.
  next.input.implants = plan.items.filter(i => i.kind === 'implant').map(i => i.typeId)
  next.input.boosters = plan.items.filter(i => i.kind === 'booster').map(i => i.typeId)
  return next
}
