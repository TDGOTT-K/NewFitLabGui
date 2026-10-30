import { createRequire } from 'node:module'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import fixture from '../../../reference/fixture.json'
import lock from '../../../tools/host-artifact-lock.json'
import { HostEngineClient } from './client'
import { HostCatalogAdapter } from '../catalog/host'
import { HostCharacterSkillClient } from '../characters/adapter'
import { decodeCatalogPage, unwrapHost, type HostBridge, type HostReply } from './host-contract'
import type { FitInput } from './types'

const require = createRequire(import.meta.url)
const { HostTransport, hostOptions } = require('../../../desktop/host-transport.cjs')
const { registerHostIpc } = require('../../../desktop/host-ipc.cjs')
const { verifyArtifact, verifyEnvironment, verifyConsumerSchemas } = require('../../../tools/verify-host-artifact.cjs')

// Real operation acceptance, never executed with synthetic endpoint responses or the old Host pin.
it('real reviewed Host: five derived operations, whole-output metadata, declarations and local SP minima cross fixed IPC losslessly', async () => {
  expect('schemaFiles' in lock, 'Requires the reviewed full post941 candidate, not the old runtime').toBe(true)
  await verifyArtifact(lock.root); await verifyConsumerSchemas(lock.root, lock); verifyEnvironment(lock.root, process.env)
  const output = resolve(process.env.FITLAB_DERIVED_EVIDENCE ?? 'output')
  await mkdir(output, { recursive: true })
  const directory = await mkdtemp(join(output, 'derived-host-'))
  const records: { method: string; params: unknown; response: unknown }[] = []
  const transport = new HostTransport(hostOptions())
  let invoke!: (event: unknown, operation: string, params: unknown) => Promise<HostReply>
  registerHostIpc({ handle: (_channel: string, handler: typeof invoke) => { invoke = handler } }, {
    async request(method: string, params: unknown) {
      const response = await transport.request(method, params)
      records.push({ method, params: structuredClone(params), response: structuredClone(response) })
      return response
    },
  }, () => true)
  const call = (operation: string, params = {}) => invoke({}, operation, params)
  const bridge: HostBridge = {
    evaluateFit: params => call('evaluateFit', params), engineInfo: () => call('engineInfo'),
    searchCatalog: params => call('searchCatalog', params), catalogType: params => call('catalogType', params),
    catalogCharges: params => call('catalogCharges', params),
    capacitorUsage: params => call('capacitorUsage', params), capacitorAverage: params => call('capacitorAverage', params),
    capacitorDiscrete: params => call('capacitorDiscrete', params), turretApplication: params => call('turretApplication', params),
    missileApplication: params => call('missileApplication', params), catalogDescription: params => call('catalogDescription', params),
    catalogTraits: params => call('catalogTraits', params), catalogEffects: params => call('catalogEffects', params),
    projectSkillPoints: params => call('projectSkillPoints', params),
  }
  try {
    const engine = new HostEngineClient(bridge), catalog = new HostCatalogAdapter(bridge)
    const input: FitInput = { hullTypeId: fixture.fits[0]!.shipId,
      modules: [{ rack: 'high', index: 0, typeId: 2889, state: 'active', chargeTypeId: 12608 }],
      drones: [], implants: [], boosters: [], skills: { defaultLevel: 5, levels: {} } }
    expect(await engine.info()).toMatchObject({ dataBuild: lock.dataBuild, dataSourceSha256: lock.dataSourceSha256 })
    const evaluated = await engine.evaluateFit(input)
    expect(evaluated.statInfo?.['cap.recharge_s']?.scale).toBe('s')
    expect(evaluated.statInfo?.['speed.max']?.scale).toBe('m/s')
    expect(evaluated.statInfo?.['dps.total']?.scale).toBe('HP/s')
    expect(evaluated.unsupported).toEqual(['cap.stability', 'damage.applied', 'fighters'])
    const usage = await engine.capacitorUsage(input), average = await engine.capacitorAverage(input), discrete = await engine.capacitorDiscrete(input)
    expect(usage.complete).toBe(true)
    expect(usage.units.rate).toBe('GJ/s')
    expect(average.usage).toEqual(usage)
    expect(average.units.fraction).toBe('0..1')
    expect(discrete.units.stableState).toBe('%')
    expect(discrete.horizonSeconds).toBe(21600)
    expect(discrete).not.toHaveProperty('samples') // v1 is summary-only, not curve acceptance.
    const target = { signatureRadiusMeters: 40, rangeMeters: 1000, angularSpeedRadPerSecond: 0.01 }
    const turret = await engine.turretApplication(input, 'high:0', target)
    expect(turret.status).toBe('available')
    expect(turret.target).toEqual(target)
    expect(turret.expectedHpPerSecond?.total).toBeGreaterThan(0)
    // Resolve the admitted ordinary light-missile family and compatible charge from the real catalog.
    const launchers = decodeCatalogPage(unwrapHost(await bridge.searchCatalog({ groupId: 509, publishedOnly: true, limit: 500 })))
    const launcher = launchers.types[0]
    expect(launcher).toBeDefined()
    const charges = decodeCatalogPage(unwrapHost(await bridge.catalogCharges({ moduleTypeId: launcher!.typeId, limit: 500 })))
    const charge = charges.types.find(type => type.groupId === 384)
    expect(charge).toBeDefined()
    const missileInput: FitInput = { ...input, modules: [{ rack: 'high', index: 0, typeId: launcher!.typeId, state: 'active', chargeTypeId: charge!.typeId }] }
    const missile = await engine.missileApplication(missileInput, 'high:0', { signatureRadiusMeters: 40, speedMetersPerSecond: 100 })
    expect(missile.status).toBe('available')
    expect(missile.values?.appliedDamagePerSecond).toBeGreaterThan(0)
    // Same public physical-admission control as accepted issue941: low:99/1183
    // is present in input but excluded from the compiled fitting, not a malformed RPC.
    const remainderInput: FitInput = { ...input, modules: [...input.modules,
      { rack: 'low', index: 99, typeId: 1183, state: 'active' }] }
    const remainderFit = await engine.evaluateFit(remainderInput)
    expect(remainderFit.issues.some(issue => issue.path === 'low:99' && issue.severity === 'error')).toBe(true)
    const remainderUsage = await engine.capacitorUsage(remainderInput)
    const remainderAverage = await engine.capacitorAverage(remainderInput)
    const remainderDiscrete = await engine.capacitorDiscrete(remainderInput)
    expect(remainderUsage.issues).toEqual(remainderFit.issues)
    expect(remainderAverage.usage.issues).toEqual(remainderFit.issues)
    expect(remainderDiscrete.issues).toEqual(remainderFit.issues)
    expect({ ...remainderUsage, issues: [] }).toEqual({ ...usage, issues: [] })
    expect({ ...remainderAverage, usage: { ...remainderAverage.usage, issues: [] } })
      .toEqual({ ...average, usage: { ...average.usage, issues: [] } })
    expect({ ...remainderDiscrete, issues: [] }).toEqual({ ...discrete, issues: [] })
    const excluded = await engine.missileApplication(remainderInput, 'low:99', { signatureRadiusMeters: 40, speedMetersPerSecond: 100 })
    expect(excluded).toMatchObject({ status: 'unavailable', reason: 'notAdmitted', source: null, values: null,
      issues: remainderFit.issues })
    expect((await engine.turretApplication(remainderInput, 'high:0', target)).issues).toEqual(remainderFit.issues)
    for (const read of ['description', 'traits', 'effects'] as const) {
      const result = await catalog[read](fixture.fits[0]!.shipId)
      expect(result.status).toBe('available')
      if (result.status === 'available') expect(result.value.typeId).toBe(fixture.fits[0]!.shipId)
    }
    const skills = new HostCharacterSkillClient(bridge)
    const profile = { defaultLevel: 5, levels: { 3300: 0 } }, before = structuredClone(profile)
    expect(await skills.points(profile, [3300])).toEqual({ status: 'available', value: 0 })
    expect(profile).toEqual(before)
    for (const [method, value] of [['fit.evaluate', evaluated], ['fit.capacitorUsage', usage], ['fit.capacitorAverage', average],
      ['fit.capacitorDiscrete', discrete], ['fit.turretApplication', turret], ['fit.missileApplication', missile]] as const) {
      expect(records.find(record => record.method === method)?.response).toEqual(value)
    }
  } finally {
    transport.dispose()
    await writeFile(join(directory, 'actual-stdio-exchanges.json'), JSON.stringify({ lock, records }, null, 2))
    console.info('[retained real derived Host originals]', directory)
  }
})
