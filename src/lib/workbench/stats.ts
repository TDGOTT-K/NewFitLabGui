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
  { key: 'cap.capacity', label: { key: 'fit.cap', params: {} } satisfies Message, unit: undefined },
  { key: 'cap.recharge_s', label: { key: 'fit.recharge', params: {} } satisfies Message, unit: 's' },
  { key: 'cap.stability', label: { key: 'fit.stability', params: {} } satisfies Message, unit: '' },
  // Maximum speed uses the current hull's official attribute37/unit11 metadata.
  { key: 'speed.max', label: { key: 'fit.speed', params: {} } satisfies Message, unit: undefined },
  { key: 'align_s', label: { key: 'fit.align', params: {} } satisfies Message, unit: 's' },
  { key: 'signature', label: { key: 'fit.signature', params: {} } satisfies Message, unit: undefined },
  { key: 'lock.range', label: { key: 'fit.range', params: {} } satisfies Message, unit: undefined },
  { key: 'lock.scanres', label: { key: 'fit.scan', params: {} } satisfies Message, unit: undefined },
  { key: 'drone.bandwidth_total_mbit_s', label: { key: 'fit.bandwidth', params: {} } satisfies Message, unit: undefined },
  { key: 'drone.bay_m3', label: { key: 'fit.bay', params: {} } satisfies Message, unit: undefined },
  { key: 'dps.total', label: { key: 'fit.dps', params: {} } satisfies Message, unit: 'HP/s' },
]
/** fe828641 FitStats.cs reads these final ship attributes directly, without scaling.
 * This is unit identity only: final values ALWAYS come from FitResult.stats.
 * Not an authority for derived/scaled stats (or speed37's Acceleration metadata). */
export const directStatAttributes = {
  'hp.shield': { id: 263, name: 'shieldCapacity', unitId: 113 },
  'hp.armor': { id: 265, name: 'armorHP', unitId: 113 },
  'hp.hull': { id: 9, name: 'hp', unitId: 113 },
  'cap.capacity': { id: 482, name: 'capacitorCapacity', unitId: 114 },
  signature: { id: 552, name: 'signatureRadius', unitId: 1 },
  'lock.range': { id: 76, name: 'maxTargetRange', unitId: 1 },
  'lock.scanres': { id: 564, name: 'scanResolution', unitId: 102 },
  'drone.bay_m3': { id: 283, name: 'droneCapacity', unitId: 9 },
  'drone.bandwidth_total_mbit_s': { id: 1271, name: 'droneBandwidth', unitId: 128 },
} as const
export function directStatUnit(hull: CatalogItem | null | undefined, hullTypeId: number, key: string): HostNames | undefined {
  if (hull?.typeId !== hullTypeId || !Object.hasOwn(directStatAttributes, key)) return undefined
  const identity = directStatAttributes[key as keyof typeof directStatAttributes]
  const attribute = hull.attributeInfo?.[identity.id]
  return attribute?.name === identity.name && attribute.unitId === identity.unitId
    ? attribute.unit?.displayName : undefined
}
/** Display metadata only: never substitute the hull's base value for computed speed. */
export function maximumSpeedUnit(hull: CatalogItem | null | undefined, hullTypeId: number): HostNames | undefined {
  if (hull?.typeId !== hullTypeId) return undefined
  const attribute = hull.attributeInfo?.[37]
  return attribute?.name === 'maxVelocity' && attribute.unitId === 11
    ? attribute.unit?.displayName : undefined
}
const resourceAttributes = {
  cpu: { id: 48, name: 'cpuOutput', unitId: 106, scale: 'tf' },
  pg: { id: 11, name: 'powerOutput', unitId: 107, scale: 'MW' },
} as const
/** Same unscaled resource units for used/total; values remain exclusively computed results. */
export function resourceUnit(hull: CatalogItem | null | undefined, hullTypeId: number, resource: 'cpu' | 'pg'): HostNames | undefined {
  if (hull?.typeId !== hullTypeId) return undefined
  const identity = resourceAttributes[resource]
  const attribute = hull.attributeInfo?.[identity.id]
  return attribute?.name === identity.name && attribute.unitId === identity.unitId
    ? attribute.unit?.displayName : undefined
}
export function stat(result: FitResult | null | undefined, key: string): number | undefined {
  if (!result || result.unsupported?.some(path => key === path || key.startsWith(path + '.'))) return undefined
  const value = result.stats[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}
/** Whole-output metadata takes precedence over legacy raw-attribute labels. No rescaling. */
export function outputStatUnit(result: FitResult | null | undefined, key: string,
  official: (names: HostNames | undefined) => string | undefined, legacy?: string): string | undefined {
  const metadata = result?.statInfo?.[key]
  if (!metadata || stat(result, key) === undefined) return legacy
  return official(metadata.unit?.displayName) ?? (['count', 'fraction'].includes(metadata.scale) ? '' : metadata.scale)
}

type ResourceKey = typeof resources[number]['key']
export type CapacityState = 'below' | 'full' | 'over' | 'unknown'

/** Compare final readings only. Localized unit strings are labels, not evidence of equal scales. */
export function resourceReading(result: FitResult | null | undefined, key: ResourceKey,
  official: (names: HostNames | undefined) => string | undefined, hullUnit?: string) {
  const usedKey = key + '.used', totalKey = key + '.total'
  const used = stat(result, usedKey), total = stat(result, totalKey)
  const legacy = key === 'calibration' ? '' : hullUnit
  const usedUnit = outputStatUnit(result, usedKey, official, legacy)
  const totalUnit = outputStatUnit(result, totalKey, official, legacy)
  const usedInfo = result?.statInfo?.[usedKey], totalInfo = result?.statInfo?.[totalKey]
  const compatible = [usedInfo, totalInfo].every(info => {
    if (!info) return true
    if (key === 'calibration') {
      // The legacy fallback is unitless; it cannot confirm an explicit output unit.
      return (info.scale === 'count' || info.scale === 'points') &&
        (info.unitId === null || !!(usedInfo && totalInfo))
    }
    const identity = resourceAttributes[key]
    return info.scale === identity.scale && (info.unitId === null || info.unitId === identity.unitId)
  })
  const matched = !usedInfo || !totalInfo || (usedInfo.scale === totalInfo.scale && usedInfo.unitId === totalInfo.unitId)
  const unit = compatible && matched && usedUnit !== undefined && totalUnit !== undefined
    ? (usedInfo ? usedUnit : totalUnit) : undefined
  const state: CapacityState = used === undefined || total === undefined || unit === undefined || total <= 0 || used < 0
    ? 'unknown' : used > total ? 'over' : used === total ? 'full' : 'below'
  return { used, total, usedUnit, totalUnit, unit, state }
}
