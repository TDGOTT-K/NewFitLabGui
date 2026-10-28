// Isolated synthetic protocol controls, NOT engine calculations or reference gameplay data.
const identity = { engineVersion: 'synthetic-contract-control', dataBuild: 3503375, dataSourceSha256: 'a'.repeat(64) }
export const syntheticUsage = { ...identity, schemaVersion: 'capacitor-usage-v1', scope: 'ownModuleActivationOnly',
  cyclePolicy: 'initialCycleIgnoreReload', activationAssumption: 'successfulActivationWithSelectedCharge',
  units: { cost: 'GJ/activation', cycle: 's/activation', rate: 'GJ/s' }, complete: true,
  totalOwnUsageGjPerSecond: 0, knownOwnUsageSubtotalGjPerSecond: 0, modules: [], issues: [], unavailableReasons: [] }
export const syntheticAverage = { schemaVersion: 'capacitor-average-v1',
  model: 'constantOwnLoadNaturalRechargeNotDiscreteActivationGuarantee', cyclePolicy: 'initialCycleIgnoreReload',
  activationAssumption: 'successfulActivationWithSelectedCharge', supplyAssumption: 'selectedChargeContinuouslyAvailableNoReload',
  units: { capacity: 'GJ', recharge: 's', rate: 'GJ/s', fraction: '0..1' }, usage: syntheticUsage,
  complete: true, capacityGj: 10, rechargeSeconds: 10, peakRechargeGjPerSecond: 2, peakSurplusGjPerSecond: 2,
  stableFromFullInAverageModel: true, stableFraction: 1, unstableFraction: 0, unavailableReasons: [] }
export const syntheticDiscrete = { ...identity, schemaVersion: 'capacitor-discrete-v1', scope: 'unchargedOwnModuleLoad',
  model: 'pyfaOwnLoad6h', startingCapacityPolicy: 'full', phasePolicy: 'identicalNonTurretGroupsStaggered',
  attributePolicy: 'frozenFinalAttributesNoHeatEvolution', horizonSeconds: 21600, maximumGroupPulses: 1000000,
  repeatPrecisionGj: 0.1, units: { capacity: 'GJ', recharge: 's', rawCycle: 'ms', groupPeriod: 'ms', cost: 'GJ/activation', time: 's', stableState: '%' },
  complete: true, capacityGj: 10, rechargeSeconds: 10, outcome: { termination: 'emptyLoad', modelStable: true,
    modelStablePercent: 100, depletionTimeSeconds: null, firstUnaffordablePulseSeconds: null, simulatedSeconds: 0,
    processedGroupPulses: 0, lowWatermarkGj: 10, highWatermarkGj: 10 }, sources: [], issues: [], unavailableReasons: [] }
export const turretTarget = { signatureRadiusMeters: 10, rangeMeters: 0, angularSpeedRadPerSecond: 0 }
export const missileTarget = { signatureRadiusMeters: 10, speedMetersPerSecond: 0 }
export const syntheticTurret = { ...identity, schemaVersion: 'turret-application-v1',
  scope: 'selectedProjectileTurretBeforeResistances', cyclePolicy: 'initialCycleIgnoreReload',
  rangeConvention: 'directReferenceSurfaceSeparation', angularConvention: 'explicitRelativeAngularSpeed',
  referenceRevision: '075d5c4585b48de6401cb52f74c679c6f994cf19', assumptions: ['synthetic-control'],
  units: { distance: 'm', angularSpeed: 'rad/s', cycle: 's', damage: 'HP', rate: 'HP/s' }, modulePath: 'high:0',
  target: turretTarget, status: 'notAdmitted', unavailableReason: 'notAdmitted', source: null, attributes: null,
  hitProbability: null, meanDamageMultiplier: null, expectedShot: null, expectedHpPerSecond: null, issues: [] }
export const syntheticMissile = { ...identity, schemaVersion: 'missile-application-v1', scope: 'selectedLightMissileSource',
  assumption: 'successfulImpactBeforeResistances', cyclePolicy: 'initialCycleIgnoreReload',
  source: { modulePath: 'high:0', moduleTypeId: 1, state: 'active', chargePath: null, chargeTypeId: null }, target: missileTarget,
  units: { radius: 'm', speed: 'm/s', baseVolley: 'HP/launch', appliedVolley: 'HP/impact', cycle: 's/launch', appliedRate: 'HP/s' },
  status: 'unsupported', reason: 'unsupportedSourceFamily', values: null, issues: [] }
export const syntheticMissileNotAdmitted = { ...syntheticMissile, source: null,
  status: 'unavailable', reason: 'notAdmitted', values: null,
  issues: [{ severity: 'error', path: 'high:0', code: 'SYNTHETIC_EXCLUDED_SOURCE', message: 'Isolated protocol control only.' }] }
