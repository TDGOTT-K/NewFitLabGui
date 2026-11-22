import type { DraftStorage } from '../workbench/drafts'
import { t } from '../i18n/keyed/messages'
import { validPlan, writePlans, type LoadoutLibrary, type LoadoutPlan } from './model'

type WriteFailure = Extract<ReturnType<typeof writePlans>, { ok: false }>
export type SaveAsNewResult = { ok: true; data: LoadoutLibrary; plan: LoadoutPlan } | WriteFailure

/** Explicit local Save As New, not an unsaved copy or a computation. Validate
 * the whole source before cloning: unsupported fields must never be projected. */
export function savePlanAsNew(storage: DraftStorage, current: LoadoutLibrary, source: unknown,
  reserved: readonly Pick<LoadoutPlan, 'id' | 'name'>[] = [], newId: string = crypto.randomUUID()): SaveAsNewResult {
  if (!validPlan(source) || source.id === newId || [...current.plans, ...reserved].some(plan => plan.id === newId)) {
    return { ok: false, reason: 'invalid' }
  }
  const names = new Set([...current.plans, ...reserved].map(plan => plan.name))
  for (let number = 1; number <= names.size + 1; number++) {
    // Saved copy names follow the public canonical suffix, not display locale.
    const suffix = t('zh-CN', 'library.copySuffix') + (number > 1 ? ` ${number}` : '')
    let stem = source.name.trim().slice(0, Math.min(65, 80 - suffix.length))
    if (/[\uD800-\uDBFF]$/.test(stem)) stem = stem.slice(0, -1)
    const name = stem + suffix
    if (names.has(name)) continue
    const copy = structuredClone(source)
    copy.id = newId; copy.name = name
    // Existing writer validates the full library, rereads its revision, and
    // acknowledges only successful storage.setItem. It never mutates current.
    const result = writePlans(storage, current, [...current.plans, copy])
    return result.ok ? { ...result, plan: structuredClone(result.data.plans.at(-1)!) } : result
  }
  return { ok: false, reason: 'invalid' }
}
