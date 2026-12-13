import type { CatalogItem } from '../catalog/types'
import { HOST_SCHEMA } from '../engine/host-contract'
import { modulePath, type FitInput, type FitResult, type Rack } from '../engine/types'
import type { WorkbenchStore } from '../workbench/store.svelte'

export type FittedTarget = 'ship' | { rack: Rack; index: number; ammo?: boolean } | { drone: number }
export type CatalogBuild = { engineVersion: string; dataBuild: number }

/** Fit-eval item keys, never a search by type or a fallback to a parent item. */
export function fittedPath(input: FitInput, target: FittedTarget, typeId: number): string | null {
  if (target === 'ship') return input.hullTypeId === typeId ? 'ship' : null
  if ('drone' in target) {
    const entries = input.drones.filter(d => d.index === target.drone)
    return entries.length === 1 && entries[0]!.typeId === typeId ? `drone:${target.drone}` : null
  }
  const slots = input.modules.filter(m => m.rack === target.rack && m.index === target.index)
  if (slots.length !== 1 || (target.ammo ? slots[0]!.chargeTypeId : slots[0]!.typeId) !== typeId) return null
  return modulePath(target) + (target.ammo ? '/charge' : '')
}

export function captureFitted(store: WorkbenchStore, target: FittedTarget, typeId: number) {
  const { input, viewOwner, catalogClient, engineClient, computation } = store
  const { inputVersion } = computation
  const path = fittedPath(input, target, typeId)
  return {
    kind: 'fitted' as const, path, inputVersion,
    // A pending calculation may finish, but only for this same committed input.
    read() {
      if (!path || store.viewOwner !== viewOwner || store.input !== input ||
        store.engineClient !== engineClient || store.catalogClient !== catalogClient ||
        computation.inputVersion !== inputVersion || computation.unavailable) return null
      const evaluation = computation.evaluation
      return evaluation === null ? undefined : evaluation.status === 'received' ? evaluation.result : null
    },
  }
}

/** Final values retain their attribute's raw scale. No derived stats, conversions,
 * direction, default values or trace semantics are implied by this dictionary. */
export function fittedSnapshot(item: CatalogItem, path: string | null, result: FitResult | null,
  build?: CatalogBuild) {
  if (!path || !item.attributeInfo || !result || result.schemaVersion !== HOST_SCHEMA ||
    !result.engineVersion || !Number.isSafeInteger(result.dataBuild) ||
    (build && (result.engineVersion !== build.engineVersion || result.dataBuild !== build.dataBuild)) ||
    !Object.hasOwn(result.items, path)) return null
  const values = result.items[path]
  if (!values) return null
  const rows = Object.entries(item.attributeInfo).flatMap(([key, attribute]) => {
    const id = Number(key)
    if (!Number.isSafeInteger(id) || id <= 0 || String(id) !== key) return []
    const value = Object.hasOwn(values, id) ? values[id] : undefined
    return [{ id, attribute, value: Number.isFinite(value) ? value : undefined }]
  })
  if (!rows.some(row => row.value !== undefined)) return null
  return { rows, diagnostic: result.issues.some(issue => issue.severity === 'error') }
}
