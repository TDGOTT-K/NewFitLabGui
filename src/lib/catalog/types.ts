import type { ModuleState, Rack } from '../engine/types'
import type { HostAttributeInfo, HostNames } from './metadata'
import type { TypeDescription, TypeTraits, TypeEffects } from '../engine/catalog-contract'

export interface FittingLayout {
  source: 'display-fixture' | 'engine'
  racks: Record<Rack, number | null>
  hardpoints?: { turret: number | null; launcher: number | null }
  unsupported?: string[]
}
export interface LoadoutSlot { kind: 'implant' | 'booster'; slot: number }

/** Normalized UI contract; wire details stay inside the catalog adapter. */
export interface CatalogItem {
  typeId: number
  name: string
  englishName: string
  groupId: number
  path: string[]
  names?: HostNames
  /** Stable path keys are independent of these display-only official maps. */
  pathNames?: HostNames[]
  attributes?: Record<number, number>
  attributeInfo?: Record<number, HostAttributeInfo>
  /** Plain display text only; absent unless supplied by the catalog. */
  description?: string
}
export type Availability<T> = { status: 'available'; value: T } | { status: 'unavailable'; reason: string }
export type CatalogFilter = { rack: Rack; index: number } | { moduleTypeId: number; rack?: Rack; index?: number } | { path: string[] } | { bay: 'drone' | 'cargo' } | null
export interface CatalogQuery {
  query: string
  mode?: 'contains' | 'prefix'
  filter?: CatalogFilter
  /** Interactive searches request one page at a time. */
  offset?: number
  signal?: AbortSignal
}
export interface CatalogResults {
  items: CatalogItem[]
  source: 'display-fixture' | 'engine' | 'unavailable'
  unavailable?: string
  /** Authoritative match count; absent when name filtering is local to loaded charge pages. */
  total?: number
  /** Host offset, before any local filtering; absent when there are no more pages. */
  nextOffset?: number
}
export interface CatalogClient {
  readonly source?: CatalogResults['source']
  /** Host catalog identity, cached by the adapter alongside type metadata. */
  info?(): Promise<{ engineVersion: string; dataBuild: number }>
  search(query: CatalogQuery): Promise<CatalogResults>
  type(typeId: number): Promise<Availability<CatalogItem>>
  charges(typeId: number, signal?: AbortSignal): Promise<Availability<number[]>>
  rack(typeId: number): Promise<Availability<Rack>>
  requirements(typeId: number): Promise<Availability<{ typeId: number; level: number }[]>>
  /** Optional until the published Host schema supplies these metadata capabilities. */
  layout?(hullTypeId: number): Promise<Availability<FittingLayout>>
  states?(typeId: number): Promise<Availability<ModuleState[]>>
  acceptedStates?(typeId: number): Promise<Availability<ModuleState[]>>
  inventory?(typeId: number): Promise<Availability<'drone' | 'cargo'>>
  /** Explicit category/attribute metadata, never a name-based rule table. */
  loadout?(typeId: number): Promise<Availability<LoadoutSlot>>
  description?(typeId: number): Promise<Availability<TypeDescription>>
  traits?(typeId: number): Promise<Availability<TypeTraits>>
  effects?(typeId: number): Promise<Availability<TypeEffects>>
}

export interface CatalogBranch { key: string; name: string; names?: HostNames; path: string[]; children: CatalogBranch[]; items: CatalogItem[] }
export interface EquipmentEditRequest {
  typeId: number
  gesture: 'double-click' | 'keyboard' | 'drag' | 'menu'
  target: CatalogFilter
}
