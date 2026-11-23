import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { expect, it } from 'vitest'
import { HostCatalogAdapter } from '../catalog/host'
import { HostEngineClient } from './client'
import { directStatUnit, stat } from '../workbench/stats'
import { officialName } from '../catalog/localization'
import { languages, type Language } from '../i18n/languages'
import type { HostBridge, HostReply } from './host-contract'
import samples from '../workbench/direct-stat-units.fixture.json'
import lock from '../../../tools/host-artifact-lock.json'

const require = createRequire(import.meta.url)
const { HostTransport, hostOptions } = require('../../../desktop/host-transport.cjs')
const { registerHostIpc } = require('../../../desktop/host-ipc.cjs')
const { verifyArtifact, verifyEnvironment } = require('../../../tools/verify-host-artifact.cjs')

// Stdio only: no Electron, native dialog, focus probe or synthetic engine response.
it('fixed Host direct units: final attributes and whole official labels match all nine unscaled stats', async () => {
  // Preserve the original unit-only reference provenance, then verify it against the actual rotated Host.
  expect(samples.commit).toBe('fe8286417b6211ae4e39138646937d80fe6a55bb')
  await verifyArtifact(lock.root); verifyEnvironment(lock.root, process.env)
  const transport = new HostTransport(hostOptions())
  const exchanges: Array<{ method: string; params: unknown; response: unknown }> = []
  let invoke!: (event: unknown, operation: string, params: unknown) => Promise<HostReply>
  registerHostIpc({ handle: (_channel: string, handler: typeof invoke) => { invoke = handler } }, {
    async request(method: string, params: unknown) {
      const response = await transport.request(method, params)
      exchanges.push({ method, params: structuredClone(params), response: structuredClone(response) })
      return response
    },
  }, () => true)
  const call = (operation: string, params = {}) => invoke({}, operation, params)
  const bridge: HostBridge = { engineInfo: () => call('engineInfo'), evaluateFit: params => call('evaluateFit', params),
    catalogType: params => call('catalogType', params), searchCatalog: params => call('searchCatalog', params),
    catalogCharges: params => call('catalogCharges', params) }
  try {
    const engine = new HostEngineClient(bridge), catalog = new HostCatalogAdapter(bridge)
    expect(await engine.info()).toMatchObject({ schemaVersion: lock.schemaVersion,
      dataBuild: lock.dataBuild, dataSourceSha256: lock.dataSourceSha256 })
    const values: Record<string, unknown>[] = []
    // GUI public catalog identities: Rifter587 (zero drone capacities), Vexor626 (nonzero).
    for (const hullTypeId of [587, 626]) {
      const loaded = await catalog.type(hullTypeId)
      expect(loaded.status).toBe('available')
      if (loaded.status !== 'available') throw new Error('Fixed Host hull metadata unavailable')
      const hull = loaded.value
      for (const defaultLevel of [0, 5]) {
        const input = { hullTypeId, modules: [], drones: [], implants: [], boosters: [], skills: { defaultLevel, levels: {} } }
        const result = await engine.evaluateFit(input)
        const observed: Record<string, unknown> = { hullTypeId, defaultLevel }
        for (const sample of samples.samples) {
          expect(hull.attributeInfo?.[sample.id]).toMatchObject({ name: sample.name, unitId: sample.unitId,
            unit: { displayName: sample.unitNames } })
          expect(Object.hasOwn(result.items.ship!, sample.id)).toBe(true)
          expect(stat(result, sample.key)).toBe(result.items.ship![sample.id])
          const names = directStatUnit(hull, input.hullTypeId, sample.key)
          expect(names).toEqual(sample.unitNames)
          for (const locale of Object.keys(languages) as Language[]) expect(officialName(names, locale)).toBe(officialName(sample.unitNames, locale))
          observed[sample.key] = { final: stat(result, sample.key), finalAttribute: result.items.ship![sample.id], base: hull.attributes?.[sample.id] }
        }
        if (defaultLevel === 5) {
          // Independently returned modified values prove that catalog base values cannot replace final stats.
          for (const id of [263, 265, 9, 482, 76, 564]) expect(result.items.ship![id]).not.toBe(hull.attributes?.[id])
        }
        for (const key of ['drone.bay_m3', 'drone.bandwidth_total_mbit_s']) {
          if (hullTypeId === 587) expect(result.stats[key]).toBe(0)
          else expect(result.stats[key]).toBeGreaterThan(0)
        }
        values.push(observed)
      }
    }
    expect(exchanges.filter(exchange => exchange.method === 'fit.evaluate').every(exchange =>
      (exchange.params as { includeStatInfo?: boolean }).includeStatInfo === true)).toBe(true)
    console.info('[actual fixed-Host direct units]', JSON.stringify({ commit: lock.commit, values }))
  } finally {
    transport.dispose()
    // Optional local evidence captures original public-fixture requests/replies, not a replacement fixture.
    if (process.env.FITLAB_DIRECT_UNIT_EVIDENCE) {
      const directory = resolve(process.env.FITLAB_DIRECT_UNIT_EVIDENCE)
      mkdirSync(directory, { recursive: true })
      writeFileSync(join(directory, 'actual-stdio-exchanges.json'), JSON.stringify({ commit: lock.commit, exchanges }, null, 2))
    }
  }
})
