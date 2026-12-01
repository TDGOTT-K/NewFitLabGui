import { validPlan, type LoadoutPlan } from './model'

/** Local basic-plan duplication only; never project unsupported external fields. */
export function copyPlan(source: unknown, reserved: readonly Pick<LoadoutPlan, 'id' | 'name'>[],
  suffix: string, newId: string = crypto.randomUUID()): LoadoutPlan | null {
  if (!validPlan(source) || !suffix.trim() || suffix.length > 20 ||
    newId === source.id || reserved.some(plan => plan.id === newId)) return null
  const names = new Set([source.name, ...reserved.map(plan => plan.name)])
  for (let number = 1; number <= names.size + 1; number++) {
    const tail = suffix + (number === 1 ? '' : ` ${number}`)
    let stem = source.name.slice(0, Math.min(65, 80 - tail.length))
    // Do not split a surrogate pair at the length boundary.
    if (/[\uD800-\uDBFF]$/.test(stem)) stem = stem.slice(0, -1)
    const name = stem + tail
    if (names.has(name)) continue
    const next = structuredClone(source)
    next.id = newId; next.name = name
    return validPlan(next) ? next : null
  }
  return null
}
