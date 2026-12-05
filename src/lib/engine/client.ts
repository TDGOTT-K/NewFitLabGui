import type { FitInput, FitResult } from './types'
import { decodeEngineInfo, decodeFitResult, desktopHost, HOST_SCHEMA, HostClientError, unwrapHost, type HostBridge } from './host-contract'
import { decodeCapacitorUsage, decodeCapacitorAverage, decodeCapacitorDiscrete, decodeTurretApplication, decodeMissileApplication,
  type CapacitorUsage, type CapacitorAverage, type CapacitorDiscrete, type TurretApplication, type MissileApplication,
  type TurretTarget, type MissileTarget } from './derived-contract'
import { assertContract } from './schema'
import { decodePlanAnalysis, type PlanAnalysis, type PlanAnalysisRequest } from './plan-analysis'
import { BOOSTER_ROLL_VERSION, decodeBoosterRoll, decodeBoosterVerification, type BoosterPlan, type BoosterTarget,
  type BoosterReceipt, type BoosterRollResult, type BoosterVerification } from './booster-plan-roll'

/** Everything the UI asks of the engine. Views depend on this interface, never on a transport. */
export interface EngineClient {
  evaluateFit(input: FitInput): Promise<FitResult>
  capacitorUsage?(input: FitInput): Promise<CapacitorUsage>
  capacitorAverage?(input: FitInput): Promise<CapacitorAverage>
  capacitorDiscrete?(input: FitInput): Promise<CapacitorDiscrete>
  turretApplication?(input: FitInput, modulePath: string, target: TurretTarget): Promise<TurretApplication>
  missileApplication?(input: FitInput, modulePath: string, target: MissileTarget): Promise<MissileApplication>
  analyzePlan?(input: PlanAnalysisRequest): Promise<PlanAnalysis>
  rollBoosters?(plan: BoosterPlan, target?: BoosterTarget): Promise<BoosterRollResult>
  verifyBoosterReceipt?(receipt: BoosterReceipt, currentPlan?: BoosterPlan): Promise<BoosterVerification>
}

/** Development-only unavailable fixture; never a live calculation. */
export class MockEngineClient implements EngineClient {
  async evaluateFit(input: FitInput): Promise<FitResult> {
    const items: FitResult['items'] = { hull: {} }
    for (const m of input.modules) items[`${m.rack}:${m.index}`] = {}
    return { items, stats: {}, issues: [{
      severity: 'warning', code: 'ENGINE_UNAVAILABLE', path: null,
      message: '演示模式：尚未接入计算引擎',
    }] }
  }
}

/** A disconnected production client never substitutes a development calculation. */
export class UnavailableEngineClient implements EngineClient {
  async evaluateFit(_input: FitInput): Promise<FitResult> {
    return { items: {}, stats: {}, issues: [{
      severity: 'warning', code: 'ENGINE_UNAVAILABLE', path: null,
      message: '尚未接入计算引擎',
    }] }
  }
}

export class HostEngineClient implements EngineClient {
  private analysisIdentity?: Pick<PlanAnalysis, 'engineVersion' | 'dataBuild' | 'dataSourceSha256'>
  constructor(private bridge: HostBridge) {}
  async evaluateFit(input: FitInput) {
    return decodeFitResult(unwrapHost(await this.bridge.evaluateFit({ ...structuredClone(input), schemaVersion: HOST_SCHEMA, includeStatInfo: true })))
  }
  async info() { return decodeEngineInfo(unwrapHost(await this.bridge.engineInfo())) }
  async analyzePlan(input: PlanAnalysisRequest) {
    if (!this.bridge.analyzePlan) throw new HostClientError('ENGINE_UNAVAILABLE', 'Plan analysis unavailable.')
    const params = structuredClone(input)
    assertContract(params.schemaVersion, 'request', params)
    if (Object.hasOwn(params, 'selected')) throw new HostClientError('ENGINE_SCHEMA', 'Expected a whole-draft analysis request.')
    if (!this.analysisIdentity) {
      const { engineVersion, dataBuild, dataSourceSha256 } = await this.info()
      this.analysisIdentity = { engineVersion, dataBuild, dataSourceSha256 }
    }
    return decodePlanAnalysis(unwrapHost(await this.bridge.analyzePlan(params)), params, this.analysisIdentity)
  }
  async rollBoosters(plan: BoosterPlan, target?: BoosterTarget) {
    if (!this.bridge.rollBoosters) throw this.unavailable()
    const captured = structuredClone({ plan, target: target ?? null })
    assertContract('pilot-plan-v2', 'request', captured.plan)
    const { dataBuild, dataSourceSha256 } = await this.info()
    const params = { schemaVersion: BOOSTER_ROLL_VERSION, ...captured, expectedData: { dataBuild, dataSourceSha256 } }
    assertContract(BOOSTER_ROLL_VERSION, 'rollRequest', params)
    return decodeBoosterRoll(unwrapHost(await this.bridge.rollBoosters(params)), params)
  }
  async verifyBoosterReceipt(receipt: BoosterReceipt, currentPlan?: BoosterPlan) {
    if (!this.bridge.verifyBoosterReceipt) throw this.unavailable()
    const params = structuredClone({ schemaVersion: BOOSTER_ROLL_VERSION, receipt, currentPlan: currentPlan ?? null })
    assertContract(BOOSTER_ROLL_VERSION, 'verifyRequest', params)
    return decodeBoosterVerification(unwrapHost(await this.bridge.verifyBoosterReceipt(params)), params)
  }
  private fit(input: FitInput) { return { ...structuredClone(input), schemaVersion: HOST_SCHEMA } }
  async capacitorUsage(input: FitInput) {
    const params = { schemaVersion: 'capacitor-usage-v1' as const, fit: this.fit(input) }
    assertContract(params.schemaVersion, 'request', params)
    if (!this.bridge.capacitorUsage) throw this.unavailable()
    return decodeCapacitorUsage(unwrapHost(await this.bridge.capacitorUsage(params)))
  }
  async capacitorAverage(input: FitInput) {
    const params = { schemaVersion: 'capacitor-average-v1' as const, fit: this.fit(input) }
    assertContract(params.schemaVersion, 'request', params)
    if (!this.bridge.capacitorAverage) throw this.unavailable()
    return decodeCapacitorAverage(unwrapHost(await this.bridge.capacitorAverage(params)))
  }
  async capacitorDiscrete(input: FitInput) {
    const params = { schemaVersion: 'capacitor-discrete-v1' as const, fit: this.fit(input) }
    assertContract(params.schemaVersion, 'request', params)
    if (!this.bridge.capacitorDiscrete) throw this.unavailable()
    return decodeCapacitorDiscrete(unwrapHost(await this.bridge.capacitorDiscrete(params)))
  }
  async turretApplication(input: FitInput, modulePath: string, target: TurretTarget) {
    const params = { schemaVersion: 'turret-application-v1' as const, fit: this.fit(input), modulePath, target: structuredClone(target) }
    assertContract(params.schemaVersion, 'request', params)
    if (!this.bridge.turretApplication) throw this.unavailable()
    const result = decodeTurretApplication(unwrapHost(await this.bridge.turretApplication(params)))
    if (result.modulePath !== modulePath || result.target.signatureRadiusMeters !== params.target.signatureRadiusMeters ||
      result.target.rangeMeters !== params.target.rangeMeters || result.target.angularSpeedRadPerSecond !== params.target.angularSpeedRadPerSecond) throw this.mismatch()
    return result
  }
  async missileApplication(input: FitInput, modulePath: string, target: MissileTarget) {
    const params = { schemaVersion: 'missile-application-v1' as const, fit: this.fit(input), modulePath, target: structuredClone(target) }
    assertContract(params.schemaVersion, 'request', params)
    // A null post941 source cannot echo a path. Bind it to an actual selected
    // input module before sending; the response schema restricts null to notAdmitted.
    if (!params.fit.modules.some(module => `${module.rack}:${module.index}` === modulePath)) throw this.mismatch()
    if (!this.bridge.missileApplication) throw this.unavailable()
    const result = decodeMissileApplication(unwrapHost(await this.bridge.missileApplication(params)))
    if ((result.source !== null && result.source.modulePath !== modulePath) || result.target.signatureRadiusMeters !== params.target.signatureRadiusMeters ||
      result.target.speedMetersPerSecond !== params.target.speedMetersPerSecond) throw this.mismatch()
    return result
  }
  private unavailable() { return new HostClientError('ENGINE_UNAVAILABLE', 'Derived output unavailable.') }
  private mismatch() { return new HostClientError('ENGINE_SCHEMA', 'NewFitlab returned a different selected source or target.') }
}

const host = desktopHost()
export const defaultEngineClient: EngineClient = host ? new HostEngineClient(host) : import.meta.env.DEV
  ? new MockEngineClient()
  : new UnavailableEngineClient()
