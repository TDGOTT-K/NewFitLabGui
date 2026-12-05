import { HostClientError } from './host-error'
import { planAnalysisHashes, planItemIdentity, planProfileIdentity } from './plan-analysis'
import type { PlanAnalysis, PlanAnalysisIdentity, PlanAnalysisRequest, PlanAnalysisRow } from './plan-analysis-types'
import { assertContract } from './schema'

export const BOOSTER_ROLL_VERSION = 'booster-plan-roll-v1' as const
type Version = { schemaVersion: typeof BOOSTER_ROLL_VERSION }
export type BoosterPlan = PlanAnalysisRequest & { schemaVersion: 'pilot-plan-v2' }
type WirePlan = BoosterPlan & { selected?: PlanAnalysisRow | null }
export type BoosterTarget = PlanAnalysisRow & { kind: 'booster' }
type DataIdentity = Pick<PlanAnalysisIdentity, 'dataBuild' | 'dataSourceSha256'>
type UnsupportedReason = 'noBooster' | 'planNotAdmitted' | 'projectionUnavailable'

export interface BoosterReceipt {
  receiptHash: string
  payload: {
    data: DataIdentity
    ruleVersion: string
    randomVersion: string
    plan: WirePlan
    target: BoosterTarget | null
    seed: number
    inputPlanHash: string
    resultPlanHash: string
    profileHash: string
    doses: {
      item: BoosterTarget
      durationSeconds: number
      rolls: { effectId: number; probability: number; sample: number; applied: boolean }[]
    }[]
  }
}

export type BoosterRollRequest = Version & {
  plan: WirePlan; expectedData: DataIdentity; target?: BoosterTarget | null; seed?: number | null
}
export type BoosterVerifyRequest = Version & { receipt: BoosterReceipt; currentPlan?: WirePlan | null }
export type BoosterRolled = Version & {
  status: 'rolled'; receipt: BoosterReceipt; resultPlan: WirePlan; prerequisiteStatus: PlanAnalysis['prerequisiteStatus']
}
export type BoosterRollResult = BoosterRolled | Version & { loadedData: DataIdentity } & (
  { status: 'stale'; reason: 'dataMismatch' } | { status: 'unsupported'; reason: UnsupportedReason }
)
export type BoosterVerification = Version & { receiptHash: string; loadedData: DataIdentity } & (
  | { status: 'verified'; reason: null; currentPlanMatch: 'matches' | 'differs' | 'notProvided' }
  | { status: 'stale'; reason: 'dataMismatch' | 'ruleMismatch'; currentPlanMatch: 'notChecked' }
  | { status: 'invalid'; reason: 'receiptMismatch'; currentPlanMatch: 'notChecked' }
  | { status: 'unsupported'; reason: UnsupportedReason; currentPlanMatch: 'notChecked' }
)

const sameRow = (a: PlanAnalysisRow, b: PlanAnalysisRow) => a.kind === b.kind && a.slot === b.slot && a.typeId === b.typeId
const sameData = (a: DataIdentity, b: DataIdentity) => a.dataBuild === b.dataBuild && a.dataSourceSha256 === b.dataSourceSha256
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const unsupported = new Set(['noBooster', 'planNotAdmitted', 'projectionUnavailable'])
const invalid = (): never => { throw new HostClientError('ENGINE_SCHEMA', 'Invalid booster plan response.') }

export function validBoosterReceipt(value: unknown): value is BoosterReceipt {
  try { assertContract(BOOSTER_ROLL_VERSION, 'receipt', value); return true }
  catch (error) {
    if (error instanceof HostClientError) return false
    throw error
  }
}

export async function decodeBoosterRoll(value: unknown, request: BoosterRollRequest): Promise<BoosterRollResult> {
  assertContract(BOOSTER_ROLL_VERSION, 'rollResponse', value)
  const result = value as BoosterRollResult
  if (result.status !== 'rolled') {
    if (result.status === 'stale'
      ? result.reason !== 'dataMismatch' || sameData(result.loadedData, request.expectedData)
      : !unsupported.has(result.reason) || !sameData(result.loadedData, request.expectedData)) invalid()
    return result
  }

  const payload = result.receipt.payload
  const target = request.target ?? null
  if (!sameData(payload.data, request.expectedData) ||
    (target ? !payload.target || !sameRow(target, payload.target) : payload.target !== null) ||
    (request.seed != null && payload.seed !== request.seed) ||
    !same(planProfileIdentity(request.plan), planProfileIdentity(result.resultPlan))) invalid()

  const doses = request.plan.items.filter(row => row.kind === 'booster' && (!target || sameRow(target, row)))
    .sort((a, b) => a.slot - b.slot)
  if (payload.doses.length !== doses.length || payload.doses.some((dose, index) =>
    !sameRow(dose.item, doses[index]!) || dose.rolls.some((roll, i) => i > 0 && dose.rolls[i - 1]!.effectId >= roll.effectId))) invalid()

  const expected = request.plan.items.map(row => {
    const dose = payload.doses.find(entry => sameRow(entry.item, row))
    return planItemIdentity(dose ? { ...row, enabledSideEffects: dose.rolls.filter(roll => roll.applied).map(roll => roll.effectId) } : row)
  })
  const actual = result.resultPlan.items.map(planItemIdentity)
  if (actual.length !== expected.length || expected.some(row => !actual.some(item => same(item, row)))) invalid()
  const [[inputPlanHash, profileHash], [receiptPlanHash, receiptProfileHash], [resultPlanHash]] = await Promise.all([
    planAnalysisHashes(request.plan), planAnalysisHashes(payload.plan), planAnalysisHashes(result.resultPlan),
  ])
  if (payload.inputPlanHash !== inputPlanHash || payload.inputPlanHash !== receiptPlanHash ||
    payload.profileHash !== profileHash || payload.profileHash !== receiptProfileHash || payload.resultPlanHash !== resultPlanHash) invalid()
  return result
}

export function decodeBoosterVerification(value: unknown, request: BoosterVerifyRequest): BoosterVerification {
  assertContract(BOOSTER_ROLL_VERSION, 'verifyResponse', value)
  const result = value as BoosterVerification
  if (result.receiptHash !== request.receipt.receiptHash) invalid()
  if (result.status === 'verified') {
    if (result.reason !== null || !sameData(result.loadedData, request.receipt.payload.data) ||
      (request.currentPlan ? !['matches', 'differs'].includes(result.currentPlanMatch) : result.currentPlanMatch !== 'notProvided')) invalid()
  } else if (result.currentPlanMatch !== 'notChecked' || (result.status === 'stale'
    ? !['dataMismatch', 'ruleMismatch'].includes(result.reason)
    : result.status === 'invalid' ? result.reason !== 'receiptMismatch' : !unsupported.has(result.reason))) invalid()
  return result
}
