import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { _electron } from '@playwright/test'
import { afterEach, describe, expect, it } from 'vitest'
import fixture from '../../../reference/fixture.json'
import { HostEngineClient } from './client'
import { HostCatalogAdapter } from '../catalog/host'
import { ALL_FIVE, type FitInput } from './types'
import type { HostBridge, HostReply } from './host-contract'

const require = createRequire(import.meta.url)
const { HostTransport, hostOptions } = require('../../../desktop/host-transport.cjs')
const { registerHostIpc } = require('../../../desktop/host-ipc.cjs')
const transports: InstanceType<typeof HostTransport>[] = []
const rifter = (): FitInput => ({ hullTypeId: fixture.fits[0]!.shipId,
  modules: [], drones: [], implants: [], boosters: [], skills: structuredClone(ALL_FIVE) })

function connect() {
  let starts = 0
  const transport = new HostTransport({ ...hostOptions(), spawnProcess: (...args: Parameters<typeof spawn>) => {
    starts++; return spawn(...args)
  } })
  transports.push(transport)
  let invoke!: (event: unknown, operation: string, params: unknown) => Promise<HostReply>
  registerHostIpc({ handle: (_channel: string, handler: typeof invoke) => { invoke = handler } }, transport, () => true)
  const call = (operation: string, params = {}) => invoke({}, operation, params)
  const bridge: HostBridge = {
    evaluateFit: params => call('evaluateFit', params), engineInfo: () => call('engineInfo'),
    searchCatalog: params => call('searchCatalog', params), catalogType: params => call('catalogType', params),
    catalogCharges: params => call('catalogCharges', params),
  }
  return { transport, bridge, starts: () => starts }
}
afterEach(() => transports.splice(0).forEach(transport => transport.dispose()))

describe('real NewFitlab fit-eval-v1 stdio', () => {
  it('evaluates the fixed Rifter, preserves Host versions/unavailable stats and ordered cargo', async () => {
    const { transport, bridge, starts } = connect(), client = new HostEngineClient(bridge)
    const input = rifter()
    const [info, result] = await Promise.all([client.info(), client.evaluateFit(input)])
    expect(result.schemaVersion).toBe('fit-eval-v1')
    expect(result.engineVersion).toBe(info.engineVersion)
    expect(result.dataBuild).toBe(info.dataBuild)
    expect(result.items.ship).toBeDefined(); expect(result.items.char).toBeDefined()
    // Locked upstream Rifter all-five golden values; no formulas live in this UI.
    expect(result.stats).toMatchObject({ 'cpu.total': 162.5, 'pg.total': 51.25, 'dps.total': 0 })
    expect(result.issues).toEqual([])
    expect(result.unsupported).toEqual(['cap.stability', 'damage.applied', 'fighters'])
    for (const name of result.unsupported) expect(Object.hasOwn(result.stats, name)).toBe(false)
    const raw = await transport.request('fit.evaluate', { ...input, schemaVersion: 'fit-eval-v1' })
    expect(result).toEqual(raw)
    expect(await client.evaluateFit({ ...input, cargo: [{ typeId: 587, quantity: 2 }, { typeId: 587, quantity: 1 }] }))
      .toEqual(result)
    expect(starts()).toBe(1)
  })

  it('uses actual catalog identities, requirements, compatible charges and gun evaluation', async () => {
    const { bridge, starts } = connect(), catalog = new HostCatalogAdapter(bridge), client = new HostEngineClient(bridge)
    const hull = (await catalog.search({ query: 'Rifter', mode: 'prefix' })).items.find(type => type.typeId === 587)
    expect(hull?.path).toEqual(['Category 6', 'Frigate'])
    expect(await catalog.rack(587)).toMatchObject({ status: 'unavailable' })
    expect(await catalog.requirements(587)).toMatchObject({ status: 'available', value: expect.arrayContaining([{ typeId: 3329, level: 1 }]) })
    const gun = (await catalog.search({ query: '200mm AutoCannon II' })).items.find(type => type.name === '200mm AutoCannon II')!
    expect(gun.typeId).toBe(2889)
    expect(await catalog.rack(gun.typeId)).toEqual({ status: 'available', value: 'high' })
    const charge = (await catalog.search({ query: 'Hail S', filter: { moduleTypeId: gun.typeId } })).items[0]!
    expect(charge.typeId).toBe(12608)
    const loaded = await client.evaluateFit({ ...rifter(), modules: [{ rack: 'high', index: 0,
      typeId: gun.typeId, state: 'active', chargeTypeId: charge.typeId }] })
    expect(loaded.items['high:0']).toBeDefined(); expect(loaded.items['high:0/charge']).toBeDefined()
    expect(loaded.stats['dps.total']).toBeGreaterThan(0)
    expect(loaded.issues).toEqual([])
    expect(starts()).toBe(1)
  })

  it('surfaces real invalid-params errors and recovers on the same child', async () => {
    const { bridge, starts } = connect(), client = new HostEngineClient(bridge)
    await expect(client.evaluateFit({ ...rifter(), hullTypeId: -1 })).rejects.toMatchObject({ code: -32602 })
    await expect(client.evaluateFit(rifter())).resolves.toMatchObject({ schemaVersion: 'fit-eval-v1', issues: [] })
    expect(starts()).toBe(1)
  })

  it('rejects pending and subsequent calls after actual process termination', async () => {
    const { transport, bridge, starts } = connect(), client = new HostEngineClient(bridge)
    await client.info()
    const request = client.evaluateFit(rifter())
    const rejected = expect(request).rejects.toMatchObject({ code: expect.stringMatching(/^ENGINE_(EXIT|EOF)$/) })
    transport.child.kill()
    await rejected
    await expect(client.info()).rejects.toMatchObject({ code: expect.stringMatching(/^ENGINE_(EXIT|EOF)$/) })
    expect(starts()).toBe(1)
  })

  it('connects the sandboxed Electron renderer through its real preload IPC', async () => {
    const { mkdtempSync, rmSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const fixtureRoot = mkdtempSync(join(tmpdir(), 'newfitlab-host-fixture-'))
    const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
    delete env.ELECTRON_RUN_AS_NODE
    delete env.FITLAB_DEV_URL
    delete env.FITLAB_MARKET_CONSENT
    env.FITLAB_GUI_DATA_ROOT = fixtureRoot
    const app = await _electron.launch({ args: ['.'], env })
    try {
      const page = await app.firstWindow()
      await page.waitForURL('**/dist/index.html')
      await page.waitForLoadState('domcontentloaded')
      const result = await page.evaluate(async input => {
        const bridge = window.fitlabEngine!
        return { info: await bridge.engineInfo(), fit: await bridge.evaluateFit({ ...input, schemaVersion: 'fit-eval-v1' }),
          node: typeof (globalThis as Record<string, unknown>).require, process: typeof (globalThis as Record<string, unknown>).process }
      }, rifter())
      expect(result.node).toBe('undefined'); expect(result.process).toBe('undefined')
      expect(result.info).toMatchObject({ ok: true, result: { schemaVersion: 'fit-eval-v1' } })
      expect(result.fit).toMatchObject({ ok: true, result: { stats: { 'cpu.total': 162.5 }, issues: [] } })
      expect(await page.evaluate(async input => window.fitlabEngine!.evaluateFit({ ...input,
        hullTypeId: -1, schemaVersion: 'fit-eval-v1' }), rifter())).toEqual({ ok: false,
        error: { code: -32602, message: 'NewFitlab rejected the request.' } })
      await page.locator('.library-row').first().click()
      await page.locator('#engine-status').filter({ hasText: '数值显示尚未验收' }).waitFor()
      await page.locator('#catalog-source').filter({ hasText: 'NewFitlab 引擎目录' }).waitFor()
      expect(await page.locator('.inspector .notice').textContent()).not.toContain('演示模式')
      // Catalog input is debounced; choosing the live adapter is not page readiness.
      await page.locator('#count').filter({ hasText: /件$/ }).waitFor()
      expect(await page.locator('#count').textContent()).toMatch(/件$/)
    } finally { await app.close(); rmSync(fixtureRoot, { recursive: true, force: true }) }
  })
})
