import type { SkillProfile } from './types'

export type PlanPilotMode = 'profile' | 'untrained'
export interface PlanAnalysisRow { kind: 'implant' | 'booster'; slot: number; typeId: number }
export interface PlanAnalysisIdentity { engineVersion: string; dataBuild: number; dataSourceSha256: string }

/** Whole-draft analysis without a selected row. */
export interface PlanAnalysisRequest {
  schemaVersion: 'pilot-plan-v1'
  items: PlanAnalysisRow[]
  pilotMode: PlanPilotMode
  profile: SkillProfile
}

export interface PlanAnalysis extends PlanAnalysisIdentity {
  schemaVersion: 'pilot-plan-v1'
  scope: 'independentPilotPlanStatic'
  planHash: string
  pilot: { mode: PlanPilotMode; profileHash: string }
  coverage: { status: 'complete' | 'partial' | 'unavailable'; requestedSlots: number; admittedSlots: number; evaluatedSlots: number }
  prerequisiteStatus: 'satisfied' | 'unsatisfied' | 'unknown'
  prerequisites: { item: PlanAnalysisRow; skillTypeId: number; requiredLevel: number; actualLevel: number; met: boolean }[]
  issues: { severity: 'warning' | 'error'; code: string; path: string | null; message: string }[]
  selected: null
}
