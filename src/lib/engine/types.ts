// Mirrors NewFitlab NEngine.Dogma.Fit (FitInput.cs, FitResult.cs). The Host JSON schema
// (NewFitlab ARCHITECTURE §8) is the source of truth; keep these in step with it.

export type ModuleState = 'offline' | 'online' | 'active' | 'overload'
export type Rack = 'low' | 'med' | 'high' | 'rig' | 'sub'

export interface FitModule {
  rack: Rack
  /** Position within the rack, counting empty slots. */
  index: number
  typeId: number
  state: ModuleState
  chargeTypeId?: number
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
}

export type IssueSeverity = 'warning' | 'error'

export interface FitIssue {
  severity: IssueSeverity
  code: string
  /** Item path such as "high:0"; null for hull-level issues. */
  path: string | null
  message: string
}

export interface FitResult {
  /** item path -> attribute id -> final value */
  items: Record<string, Record<number, number>>
  /** derived stats such as "dps.total" */
  stats: Record<string, number>
  issues: FitIssue[]
}

export const modulePath = (m: Pick<FitModule, 'rack' | 'index'>): string => `${m.rack}:${m.index}`

export const ALL_FIVE: SkillProfile = { levels: {}, defaultLevel: 5 }
export const NO_SKILLS: SkillProfile = { levels: {}, defaultLevel: 0 }
