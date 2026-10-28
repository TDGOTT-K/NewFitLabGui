import type { FitIssue, ModuleState } from './types'
import type { FitEvalRequest } from './host-contract'
import { assertContract } from './schema'

interface Identity { engineVersion: string; dataBuild: number; dataSourceSha256: string }
export interface CapacitorSource { effectId: number; dischargeAttributeId: number | null; durationAttributeId: number | null }
export interface CapacitorUsage extends Identity {
  schemaVersion: 'capacitor-usage-v1'; scope: 'ownModuleActivationOnly'; cyclePolicy: 'initialCycleIgnoreReload'
  activationAssumption: 'successfulActivationWithSelectedCharge'
  units: { cost: 'GJ/activation'; cycle: 's/activation'; rate: 'GJ/s' }
  complete: boolean; totalOwnUsageGjPerSecond: number | null; knownOwnUsageSubtotalGjPerSecond: number
  modules: { path: string; typeId: number; state: ModuleState; status: 'inactive' | 'receiptExcluded' | 'available' | 'unavailable'
    source: CapacitorSource | null; costGjPerActivation: number | null; cycleSeconds: number | null
    ownUsageGjPerSecond: number | null; unavailableReason: string | null }[]
  issues: FitIssue[]; unavailableReasons: string[]
}
export interface CapacitorAverage {
  schemaVersion: 'capacitor-average-v1'; model: 'constantOwnLoadNaturalRechargeNotDiscreteActivationGuarantee'
  cyclePolicy: 'initialCycleIgnoreReload'; activationAssumption: 'successfulActivationWithSelectedCharge'
  supplyAssumption: 'selectedChargeContinuouslyAvailableNoReload'
  units: { capacity: 'GJ'; recharge: 's'; rate: 'GJ/s'; fraction: '0..1' }; usage: CapacitorUsage; complete: boolean
  capacityGj: number | null; rechargeSeconds: number | null; peakRechargeGjPerSecond: number | null
  peakSurplusGjPerSecond: number | null; stableFromFullInAverageModel: boolean | null
  stableFraction: number | null; unstableFraction: number | null; unavailableReasons: { path: string | null; reason: string }[]
}
export interface CapacitorDiscrete extends Identity {
  schemaVersion: 'capacitor-discrete-v1'; scope: 'unchargedOwnModuleLoad'; model: 'pyfaOwnLoad6h'
  startingCapacityPolicy: 'full'; phasePolicy: 'identicalNonTurretGroupsStaggered'; attributePolicy: 'frozenFinalAttributesNoHeatEvolution'
  horizonSeconds: 21600; maximumGroupPulses: 1000000; repeatPrecisionGj: 0.1
  units: { capacity: 'GJ'; recharge: 's'; rawCycle: 'ms'; groupPeriod: 'ms'; cost: 'GJ/activation'; time: 's'; stableState: '%' }
  complete: boolean; capacityGj: number | null; rechargeSeconds: number | null
  outcome: { termination: 'emptyLoad' | 'horizonReached' | 'periodicReferenceConvergence' | 'unaffordablePulse' |
    'unavailable' | 'operationLimit' | 'referenceZeroBoundaryUnavailable' | 'nonFiniteOutcome'
    modelStable: boolean | null; modelStablePercent: number | null; depletionTimeSeconds: number | null
    firstUnaffordablePulseSeconds: number | null; simulatedSeconds: number; processedGroupPulses: number
    lowWatermarkGj: number | null; highWatermarkGj: number | null }
  sources: { path: string; typeId: number; state: 'active' | 'overload'; source: CapacitorSource
    costGjPerActivation: number; rawCycleMilliseconds: number; groupPeriodMilliseconds: number; identicalModules: number }[]
  issues: FitIssue[]; unavailableReasons: string[]
}
export interface TurretTarget { signatureRadiusMeters: number; rangeMeters: number; angularSpeedRadPerSecond: number }
export interface MissileTarget { signatureRadiusMeters: number; speedMetersPerSecond: number }
export interface Damage { em: number; thermal: number; kinetic: number; explosive: number; total: number }
export interface TurretApplication extends Identity {
  schemaVersion: 'turret-application-v1'; scope: 'selectedProjectileTurretBeforeResistances'; cyclePolicy: 'initialCycleIgnoreReload'
  rangeConvention: 'directReferenceSurfaceSeparation'; angularConvention: 'explicitRelativeAngularSpeed'
  referenceRevision: '075d5c4585b48de6401cb52f74c679c6f994cf19'; assumptions: string[]
  units: { distance: 'm'; angularSpeed: 'rad/s'; cycle: 's'; damage: 'HP'; rate: 'HP/s' }
  modulePath: string; target: TurretTarget
  status: 'available' | 'unsupportedFamily' | 'inactive' | 'unloaded' | 'notAdmitted' | 'unavailable'
  unavailableReason: string | null
  source: { moduleTypeId: number; chargeTypeId: number | null; state: ModuleState; effectId: number | null } | null
  attributes: { trackingRadPerSecond: number; signatureResolutionMeters: number; optimalMeters: number
    falloffMeters: number; cycleSeconds: number; damageMultiplier: number; chargeDamage: Damage
    provenance: { path: string; attributeId: number; value: number; origin: 'finalAttribute' | 'sdeDefault' }[] } | null
  hitProbability: number | null; meanDamageMultiplier: number | null
  expectedShot: Damage | null; expectedHpPerSecond: Damage | null; issues: FitIssue[]
}
export interface MissileApplication extends Identity {
  schemaVersion: 'missile-application-v1'; scope: 'selectedLightMissileSource'
  assumption: 'successfulImpactBeforeResistances'; cyclePolicy: 'initialCycleIgnoreReload'
  // Baseline v1, not the prospective issue941 notAdmitted extension. Rebind to final actual schema before rotation.
  source: { modulePath: string; moduleTypeId: number; state: ModuleState; chargePath: string | null; chargeTypeId: number | null }
  target: MissileTarget
  units: { radius: 'm'; speed: 'm/s'; baseVolley: 'HP/launch'; appliedVolley: 'HP/impact'; cycle: 's/launch'; appliedRate: 'HP/s' }
  status: 'available' | 'unsupported' | 'unavailable'; reason: string | null
  values: { explosionRadiusMeters: number; explosionVelocityMetersPerSecond: number; damageReductionFactor: number
    characterDamageMultiplier: number; cycleSeconds: number; baseVolley: Damage; applicationFactor: number
    appliedVolley: Damage; appliedDamagePerSecond: number } | null
  issues: FitIssue[]
}
export type DerivedVersion = CapacitorUsage['schemaVersion'] | CapacitorAverage['schemaVersion'] | CapacitorDiscrete['schemaVersion']
export interface CapacitorRequest<V extends DerivedVersion = DerivedVersion> { schemaVersion: V; fit: FitEvalRequest }
export interface TurretApplicationRequest { schemaVersion: 'turret-application-v1'; fit: FitEvalRequest; modulePath: string; target: TurretTarget }
export interface MissileApplicationRequest { schemaVersion: 'missile-application-v1'; fit: FitEvalRequest; modulePath: string; target: MissileTarget }
function decode<T>(version: string, value: unknown): T { assertContract(version, 'response', value); return value as T }
export const decodeCapacitorUsage = (value: unknown) => decode<CapacitorUsage>('capacitor-usage-v1', value)
export const decodeCapacitorAverage = (value: unknown) => decode<CapacitorAverage>('capacitor-average-v1', value)
export const decodeCapacitorDiscrete = (value: unknown) => decode<CapacitorDiscrete>('capacitor-discrete-v1', value)
export const decodeTurretApplication = (value: unknown) => decode<TurretApplication>('turret-application-v1', value)
export const decodeMissileApplication = (value: unknown) => decode<MissileApplication>('missile-application-v1', value)
