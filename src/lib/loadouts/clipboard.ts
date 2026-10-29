import type { CatalogClient } from '../catalog/types'
import { validPlan, type LoadoutItem, type LoadoutPlan } from './model'
import { t } from '../i18n/keyed/messages'

const MAX_TEXT = 256 * 1024
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const keys = (value: Record<string, unknown>, allowed: string[]) => Object.keys(value).every(key => allowed.includes(key))
const text = (value: unknown): value is string => typeof value === 'string' && !!value.trim() && value.length <= 80
const integer = (value: unknown, max = 2147483647): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= max
export type ClipboardPlan = Pick<LoadoutPlan, 'name' | 'items'> & { sourceId?: string }
export type PlanPaste = { status: 'available'; value: ClipboardPlan } | { status: 'invalid' | 'unavailable' }

/** Strict public old envelope. Identity/revision/time are deliberately retired
 * on Paste, never used to update a saved record. Other content is not projected. */
export function parsePlanClipboard(raw: string): PlanPaste {
  if (!raw || raw.length > MAX_TEXT) return { status: 'invalid' }
  let envelope: unknown
  try { envelope = JSON.parse(raw) } catch { return { status: 'invalid' } }
  if (!object(envelope) || envelope.format !== 'fitlab-loadout' || !object(envelope.plan)) return { status: 'invalid' }
  if (!keys(envelope, ['format', 'plan'])) return { status: 'unavailable' }
  const plan = envelope.plan
  if (!keys(plan, ['id', 'revision', 'updatedAt', 'folder', 'name', 'implants', 'boosters'])) return { status: 'unavailable' }
  if (!text(plan.name) || !Array.isArray(plan.implants) || !Array.isArray(plan.boosters) || plan.implants.length > 10 || plan.boosters.length > 100 ||
    ('id' in plan && !text(plan.id)) || ('revision' in plan && !integer(plan.revision, Number.MAX_SAFE_INTEGER)) ||
    ('updatedAt' in plan && (typeof plan.updatedAt !== 'string' || plan.updatedAt.length > 100))) return { status: 'invalid' }
  if ('folder' in plan && plan.folder !== '') return { status: 'unavailable' }
  const items: LoadoutItem[] = []
  for (const kind of ['implant', 'booster'] as const) {
    for (const item of plan[kind === 'implant' ? 'implants' : 'boosters'] as unknown[]) {
      if (!object(item) || !integer(item.typeId) || !integer(item.slot, kind === 'implant' ? 10 : 1000)) return { status: 'invalid' }
      // Even explicit enabledSideEffects:[] has no established equivalence to
      // omission. Historical booster records carrying it remain unavailable.
      if (!keys(item, ['typeId', 'slot'])) return { status: 'unavailable' }
      items.push({ typeId: item.typeId, kind, slot: item.slot })
    }
  }
  const basic = { name: plan.name, items }
  return validPlan({ ...basic, id: 'clipboard-validation' })
    ? { status: 'available', value: { ...basic, ...(typeof plan.id === 'string' ? { sourceId: plan.id } : {}) } } : { status: 'invalid' }
}

/** Nonempty imports need the actual engine-backed adapter capability. These
 * checks are kind/slot admission only, never effect or calculation evidence. */
export async function admitPlanClipboard(raw: string, client: CatalogClient): Promise<PlanPaste> {
  const parsed = parsePlanClipboard(raw)
  if (parsed.status !== 'available' || !parsed.value.items.length) return parsed
  if (client.source !== 'engine' || !client.loadout) return { status: 'unavailable' }
  const capability = client.loadout
  try {
    for (const item of parsed.value.items) {
      const declared = await client.loadout(item.typeId)
      if (client.source !== 'engine' || client.loadout !== capability) return { status: 'unavailable' }
      if (declared.status !== 'available') return { status: 'unavailable' }
      if (declared.value.kind !== item.kind || declared.value.slot !== item.slot) return { status: 'invalid' }
    }
    return parsed
  } catch { return { status: 'unavailable' } }
}

/** Exact basic content only; never serialize advanced fields through projection. */
export function encodePlanClipboard(source: unknown): string | null {
  if (!validPlan(source)) return null
  const plan = { name: source.name, folder: '',
    implants: source.items.filter(item => item.kind === 'implant').map(({ typeId, slot }) => ({ typeId, slot })),
    boosters: source.items.filter(item => item.kind === 'booster').map(({ typeId, slot }) => ({ typeId, slot })),
  }
  const raw = JSON.stringify({ format: 'fitlab-loadout', plan })
  return parsePlanClipboard(raw).status === 'available' ? raw : null
}

/** The destination is an independent unsaved GUI record, never a library write. */
export function pastedPlan(value: ClipboardPlan, reserved: readonly Pick<LoadoutPlan, 'id' | 'name'>[], newId: string = crypto.randomUUID()): LoadoutPlan | null {
  if (value.sourceId === newId || reserved.some(plan => plan.id === newId)) return null
  const names = new Set(reserved.map(plan => plan.name))
  for (let number = 1; number <= names.size + 1; number++) {
    // Persisted copy content follows the public canonical suffix, not the UI locale.
    const suffix = t('zh-CN', 'library.copySuffix') + (number > 1 ? ` ${number}` : '')
    let stem = value.name.slice(0, Math.min(65, 80 - suffix.length))
    if (/[\uD800-\uDBFF]$/.test(stem)) stem = stem.slice(0, -1)
    const name = stem + suffix
    if (names.has(name)) continue
    const plan = { id: newId, name, items: structuredClone(value.items) }
    return validPlan(plan) ? plan : null
  }
  return null
}
