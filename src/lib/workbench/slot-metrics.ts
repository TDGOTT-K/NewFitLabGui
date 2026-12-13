import type { CatalogItem } from '../catalog/types'
import type { FitModule, FitResult } from '../engine/types'
import { modulePath } from '../engine/types'
import type { Message } from '../i18n/keyed/messages'

// Frozen nativeSlotMetrics (nengine-view.js:20–30), unscaled final attributes only.
// Weapon contributions and missile flight are not fit-eval-v1 item attributes.
const direct = [
  { group: 'resources', id: 50, name: 'cpu', unitId: 106, label: { key: 'fit.cpu', params: {} } satisfies Message },
  { group: 'resources', id: 30, name: 'power', unitId: 107, label: { key: 'slots.metricPg', params: {} } satisfies Message },
  { group: 'details', id: 73, name: 'duration', unitId: 101, label: { key: 'slots.metricCycle', params: {} } satisfies Message },
  { group: 'details', id: 54, name: 'maxRange', unitId: 1, label: { key: 'slots.metricOptimal', params: {} } satisfies Message },
  { group: 'details', id: 158, name: 'falloff', unitId: 1, label: { key: 'slots.metricFalloff', params: {} } satisfies Message },
] as const

function finalValue(result: FitResult | null | undefined, path: string, id: number) {
  const item = result?.items?.[path]
  if (!item || !Object.hasOwn(item, id) || result?.unsupported?.some(key =>
    key === 'items' || key === path || key === path + '/' + id || key === 'items.' + path || key === 'items.' + path + '.' + id)) return
  const value = item[id]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

export function slotMetrics(module: FitModule, item: CatalogItem | undefined, result: FitResult | null, before?: FitResult) {
  const path = modulePath(module)
  const metadata = item?.typeId === module.typeId ? item.attributeInfo : undefined
  function reading(id: number) {
    const value = finalValue(result, path, id)
    const previous = finalValue(before, path, id)
    return { id, value, previous, changed: !!before && value !== previous }
  }
  if (module.rack === 'rig') {
    // Only the item's own named attributes, never a sum, guessed size map or catalog value.
    const rig = [
      { name: 'upgradeCost', label: { key: 'fit.calibration', params: {} } satisfies Message },
      { name: 'rigSize', label: { key: 'slots.metricSize', params: {} } satisfies Message },
    ]
    return rig.map(({ name, label }) => {
      const match = Object.entries(metadata ?? {}).find(([, info]) => info.name === name)
      const field = match ? reading(Number(match[0])) : undefined
      return { group: 'rig', name, label, id: field?.id, value: field?.value, previous: field?.previous,
        changed: field?.changed ?? false, unit: match?.[1].unit?.displayName, title: match?.[1].displayName }
    })
  }
  return direct.flatMap(({ id, name, unitId, group, label }) => {
    const field = reading(id)
    if (field.value === undefined && field.previous === undefined) return []
    const info = metadata?.[id]
    // As for direct inspector stats, absent display metadata cannot supply a unit
    // or erase a final number. Never borrow a ship output unit or rescale it.
    const identity = info?.name === name && info.unitId === unitId ? info : undefined
    return [{ ...field, name, group, label, unit: identity?.unit?.displayName, title: identity?.displayName }]
  })
}

export function capacity(value: number | null | undefined) {
  return value != null && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

export function limitClass(used: number | undefined, total: number | undefined) {
  if (used === undefined || total === undefined || !Number.isFinite(used) || !Number.isFinite(total)) return
  return used < total ? 'limit-free' : used === total ? 'limit-full' : 'limit-over'
}
