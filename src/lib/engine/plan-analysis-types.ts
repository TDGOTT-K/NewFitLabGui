import type { SkillProfile } from './types'

export type PlanPilotMode = 'profile' | 'untrained'
export interface PlanAnalysisRow { kind: 'implant' | 'booster'; slot: number; typeId: number }
export interface PlanAnalysisItem extends PlanAnalysisRow { enabledSideEffects?: number[] }
export interface PlanAnalysisIdentity { engineVersion: string; dataBuild: number; dataSourceSha256: string }
export type PlanAnalysisVersion = 'pilot-plan-v1' | 'pilot-plan-v2'

/** Whole-draft analysis without a selected row. */
export interface PlanAnalysisRequest {
  schemaVersion: PlanAnalysisVersion
  items: PlanAnalysisItem[]
  pilotMode: PlanPilotMode
  profile: SkillProfile
}

export interface PlanSideEffect { effectId: number; displayName: string; chanceAttributeId: number; enabled: boolean }
export type PlanBoosterEffects = { item: PlanAnalysisRow } & (
  | { status: 'available'; unavailableReason: null; effects: PlanSideEffect[] }
  | { status: 'unavailable'; unavailableReason: 'slotNotAdmitted' | 'sideEffectMetadataUnavailable'; effects: [] }
)

export interface PlanAnalysis extends PlanAnalysisIdentity {
  schemaVersion: PlanAnalysisVersion
  scope: 'independentPilotPlanStatic'
  planHash: string
  pilot: { mode: PlanPilotMode; profileHash: string }
  coverage: { status: 'complete' | 'partial' | 'unavailable'; requestedSlots: number; admittedSlots: number; evaluatedSlots: number }
  prerequisiteStatus: 'satisfied' | 'unsatisfied' | 'unknown'
  prerequisites: { item: PlanAnalysisRow; skillTypeId: number; requiredLevel: number; actualLevel: number; met: boolean }[]
  issues: { severity: 'warning' | 'error'; code: string; path: string | null; message: string }[]
  selected: null
  boosterEffects?: PlanBoosterEffects[]
}
