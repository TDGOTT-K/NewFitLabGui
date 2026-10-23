import type { FitResult } from '../engine/types'
import type { Message } from '../i18n/keyed/messages'
import type { CatalogItem } from '../catalog/types'
import type { HostNames } from '../catalog/metadata'

// Names and units from ARCHITECTURE §8.1 / cases/README. Formatting only.
export const resources = [
  { key: 'cpu', label: { key: 'fit.cpu', params: {} } satisfies Message, unit: undefined },
  { key: 'pg', label: { key: 'fit.pg', params: {} } satisfies Message, unit: undefined },
  { key: 'calibration', label: { key: 'fit.calibration', params: {} } satisfies Message, unit: '' },
] as const
export const defenses = [
  { key: 'shield', label: { key: 'fit.shield', params: {} } satisfies Message },
  { key: 'armor', label: { key: 'fit.armor', params: {} } satisfies Message },
  { key: 'hull', label: { key: 'fit.hull', params: {} } satisfies Message },
]
export const channels = [
  { key: 'em', label: { key: 'fit.em', params: {} } satisfies Message },
  { key: 'thermal', label: { key: 'fit.thermal', params: {} } satisfies Message },
  { key: 'kinetic', label: { key: 'fit.kinetic', params: {} } satisfies Message },
  { key: 'explosive', label: { key: 'fit.explosive', params: {} } satisfies Message },
]
export const shipStats = [
  { key: 'cap.capacity', label: { key: 'fit.cap', params: {} } satisfies Message, unit: 'GJ' },
  { key: 'cap.recharge_s', label: { key: 'fit.recharge', params: {} } satisfies Message, unit: 's' },
  { key: 'cap.stability', label: { key: 'fit.stability', params: {} } satisfies Message, unit: '' },
  // Maximum speed uses the current hull's official attribute37/unit11 metadata.
  { key: 'speed.max', label: { key: 'fit.speed', params: {} } satisfies Message, unit: undefined },
  { key: 'align_s', label: { key: 'fit.align', params: {} } satisfies Message, unit: 's' },
  { key: 'signature', label: { key: 'fit.signature', params: {} } satisfies Message, unit: 'm' },
  { key: 'lock.range', label: { key: 'fit.range', params: {} } satisfies Message, unit: 'm' },
  { key: 'lock.scanres', label: { key: 'fit.scan', params: {} } satisfies Message, unit: 'mm' },
  { key: 'drone.bandwidth_total_mbit_s', label: { key: 'fit.bandwidth', params: {} } satisfies Message, unit: 'Mbit/s' },
  { key: 'drone.bay_m3', label: { key: 'fit.bay', params: {} } satisfies Message, unit: 'm³' },
  { key: 'dps.total', label: { key: 'fit.dps', params: {} } satisfies Message, unit: 'HP/s' },
]
/** Display metadata only: never substitute the hull's base value for computed speed. */
export function maximumSpeedUnit(hull: CatalogItem | null | undefined, hullTypeId: number): HostNames | undefined {
  if (hull?.typeId !== hullTypeId) return undefined
  const attribute = hull.attributeInfo?.[37]
  return attribute?.name === 'maxVelocity' && attribute.unitId === 11
    ? attribute.unit?.displayName : undefined
}
/** Same unscaled resource units for used/total; values remain exclusively computed results. */
export function resourceUnit(hull: CatalogItem | null | undefined, hullTypeId: number, resource: 'cpu' | 'pg'): HostNames | undefined {
  if (hull?.typeId !== hullTypeId) return undefined
  const identity = resource === 'cpu' ? { id: 48, name: 'cpuOutput', unitId: 106 }
    : { id: 11, name: 'powerOutput', unitId: 107 }
  const attribute = hull.attributeInfo?.[identity.id]
  return attribute?.name === identity.name && attribute.unitId === identity.unitId
    ? attribute.unit?.displayName : undefined
}
export function stat(result: FitResult | null | undefined, key: string): number | undefined {
  if (!result || result.unsupported?.some(path => key === path || key.startsWith(path + '.'))) return undefined
  const value = result.stats[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}
