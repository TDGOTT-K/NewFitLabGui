import type { HostNames } from '../catalog/metadata'

// NewFitlab Host fit-eval-v1, not internal Dogma DTOs.

export type ModuleState = 'offline' | 'online' | 'active' | 'overload'
export type Rack = 'low' | 'med' | 'high' | 'rig' | 'sub'

export interface FitModule {
  rack: Rack
  /** Position within the rack, counting empty slots. */
  index: number
  typeId: number
  state: ModuleState
  chargeTypeId?: number | null
}

export interface FitDrone {
  index: number
  typeId: number
  count: number
  active: number
}

export interface SkillProfile {
  /** skill type id -> level */
  levels: Record<number, number>
  defaultLevel: number
}

export interface FitInput {
  hullTypeId: number
  modules: FitModule[]
  drones: FitDrone[]
  implants: number[]
  boosters: number[]
  skills: SkillProfile
  /** Ordered stacks, including duplicates; cargo has no static fitting effect. */
  cargo?: { typeId: number; quantity: number }[] | null
}

export type IssueSeverity = 'warning' | 'error'

/** Output metadata describes the returned number, never a conversion instruction. */
export interface FitStatInfo {
  scale: 'tf' | 'MW' | 'count' | 'GJ' | 's' | 'GJ/s' | 'HP/s' | 'm/s' | 'm' | 'mm' | 'points' | 'm3' | 'Mbit/s' | 'AU/s' | 'HP' | 'fraction'
  unitId: number | null
  unit: { displayName: HostNames } | null
  provenance: { traits: string[]; sourceAttributes: { attributeId: number; name: string; unitId: number | null }[] }
}

export interface FitIssue {
  severity: IssueSeverity
  code: string
  /** Item path such as "high:0"; null for hull-level issues. */
  path: string | null
  message: string
}

export interface FitResult {
  /** Absent on disconnected/development clients; always present on Host results. */
  schemaVersion?: 'fit-eval-v1'
  engineVersion?: string
  dataBuild?: number
  unsupported?: string[]
  /** item path -> attribute id -> final value */
  items: Record<string, Record<number, number>>
  /** derived stats such as "dps.total" */
  stats: Record<string, number>
  statInfo?: Record<string, FitStatInfo>
  issues: FitIssue[]
}

export interface HostFitResult extends FitResult {
  schemaVersion: 'fit-eval-v1'
  engineVersion: string
  dataBuild: number
  unsupported: string[]
}

export const modulePath = (m: Pick<FitModule, 'rack' | 'index'>): string => `${m.rack}:${m.index}`

export const ALL_FIVE: SkillProfile = { levels: {}, defaultLevel: 5 }
export const NO_SKILLS: SkillProfile = { levels: {}, defaultLevel: 0 }
