import type { LoadoutItem } from './model'

/** Declared local record entries only, not metadata/admission or fitting stats. */
export function planItemCounts(items: readonly Pick<LoadoutItem, 'kind'>[]) {
  let implants = 0, boosters = 0
  for (const item of items) {
    if (item.kind === 'implant') implants++
    else if (item.kind === 'booster') boosters++
  }
  return { implants, boosters }
}
