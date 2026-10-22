/** Draft identity compares persisted values, including signed zero and absent/null
 * cargo. Localized notices, evaluation results and history length are not values. */
export function sameDraftValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false
  if (Array.isArray(left) !== Array.isArray(right)) return false
  if (Array.isArray(left) && Array.isArray(right) && left.length !== right.length) return false
  const a = Object.keys(left), b = Object.keys(right)
  return a.length === b.length && a.every(key => Object.hasOwn(right, key) &&
    sameDraftValue((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key]))
}
