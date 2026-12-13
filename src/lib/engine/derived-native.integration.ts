import { expect as ui, type ElectronApplication, type Page } from '@playwright/test'
import { fixtureElectron as _electron } from '../../../tests/helpers/fixture-electron'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import fixture from '../../../reference/fixture.json'
import lock from '../../../tools/host-artifact-lock.json'
import type { HostFitResult } from './types'
import type { CapacitorUsage, TurretApplication } from './derived-contract'
import type { FitEvalRequest } from './host-contract'
import { t } from '../i18n/keyed/messages'
import { createPersonalFit } from '../../../tests/helpers/create-personal-fit'
import { cleanupActiveOwnedElectron, runOwnedElectron, type TeardownRecord } from '../../../tests/helpers/owned-electron'

type Exchange = { method: string; params: unknown; response: unknown }
type Recorder = { derivedNativeExchanges: Exchange[] }
const exchanges = (app: ElectronApplication) => app.evaluate(() => (globalThis as unknown as Recorder).derivedNativeExchanges)
async function target(page: Page) {
  const panel = page.locator('#damage-application')
  for (const [field, value] of Object.entries({ signatureRadiusMeters: '40', rangeMeters: '1000', angularSpeedRadPerSecond: '0.01', speedMetersPerSecond: '100' })) {
    await panel.locator(`input[name="${field}"]`).fill(value)
  }
  await panel.getByRole('button', { name: t('zh-CN', 'derived.applyTarget'), exact: true }).click()
}
async function observe(app: ElectronApplication) {
  await app.evaluate((_electron, source) => {
    const { createRequire } = process.getBuiltinModule('module')
    const { HostTransport } = createRequire(source)(source), original = HostTransport.prototype.request
    ;(globalThis as unknown as Recorder).derivedNativeExchanges = []
    HostTransport.prototype.request = async function (method: string, params: unknown) {
      const captured = structuredClone(params), response = await original.call(this, method, params)
      ;(globalThis as unknown as Recorder).derivedNativeExchanges.push({ method, params: captured, response: structuredClone(response) })
      return response
    }
  }, resolve('desktop/host-transport.cjs'))
}
afterEach(cleanupActiveOwnedElectron)

it('real sandboxed Host panels preserve the exact saved fit across target edits, reentry and fresh main restart', async () => {
  expect('schemaFiles' in lock, 'Requires verified post941 runtime rotation').toBe(true)
  const output = resolve(process.env.FITLAB_DERIVED_EVIDENCE ?? 'output')
  await mkdir(output, { recursive: true })
  const directory = await mkdtemp(join(output, 'derived-native-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_DEV_URL; delete env.FITLAB_MARKET_CONSENT
  env.FITLAB_GUI_DATA_ROOT = join(directory, 'isolated-public-fixture')
  const file = join(env.FITLAB_GUI_DATA_ROOT, 'newfitlab-gui/personal-fits.v1.json')
  const records: TeardownRecord[] = [], actual: Record<string, unknown> = { lock, directory, records }
  let saved: string, savedRequest: FitEvalRequest
  try {
    await runOwnedElectron(() => _electron.launch({ args: ['.'], env }), async app => {
      const page = await app.firstWindow(), errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.route('https://images.evetech.net/**', route => route.abort())
      await page.waitForURL(/\/dist\/desktop\.html(?:#.*)?$/, { waitUntil: 'domcontentloaded' })
      await observe(app)
      const prefs = await app.evaluate(({ BrowserWindow }) => {
        const window = BrowserWindow.getAllWindows()[0]!
        const prefs = (window.webContents as unknown as { getLastWebPreferences(): {
          sandbox: boolean; contextIsolation: boolean; nodeIntegration: boolean
        } }).getLastWebPreferences()
        return { visible: window.isVisible(), sandbox: prefs.sandbox, contextIsolation: prefs.contextIsolation, nodeIntegration: prefs.nodeIntegration }
      })
      expect(prefs).toEqual({ visible: true, sandbox: true, contextIsolation: true, nodeIntegration: false })
      expect(await page.evaluate(() => ({ require: typeof (globalThis as Record<string, unknown>).require,
        process: typeof (globalThis as Record<string, unknown>).process }))).toEqual({ require: 'undefined', process: 'undefined' })
      actual.security = prefs
      await createPersonalFit(page, fixture.fits[0]!.shipId)
      const slot = page.locator('.slot[data-rack="high"][data-index="0"]')
      await slot.locator('.module').click(); await page.locator('#search').fill('200mm AutoCannon II')
      await page.locator('#tree [data-id="2889"]').dblclick()
      await slot.locator('.module').click({ button: 'right' })
      await page.getByRole('menuitem', { name: '激活', exact: true }).click()
      await slot.locator('.ammo').click(); await page.locator('#search').fill('Hail S')
      await page.locator('#tree [data-id="12608"]').dblclick()
      await page.mouse.move(1400, 80)
      await ui(page.locator('#engine-status')).toHaveText(t('zh-CN', 'fit.available'))
      await page.locator('#save-fit').click(); await ui(page.locator('#save')).toHaveText(t('zh-CN', 'personal.saved'))
      saved = await readFile(file, 'utf8'); savedRequest = JSON.parse(saved).fits[0].request
      expect(savedRequest).not.toHaveProperty('includeStatInfo')
      const stored = await page.evaluate(() => ({ ...localStorage }))
      await slot.locator('.module').click()
      await target(page)
      await ui(page.locator('[data-application-status=turret]')).toHaveText('available')
      const results = await exchanges(app)
      const turret = results.filter(record => record.method === 'fit.turretApplication').at(-1)!.response as TurretApplication
      await ui(page.locator('[data-derived=turret-application]')).toHaveAttribute('data-value', String(turret.expectedHpPerSecond!.total))
      const usage = results.filter(record => record.method === 'fit.capacitorUsage').at(-1)!.response as CapacitorUsage
      await ui(page.locator('[data-derived=usage]')).toHaveAttribute('data-value', String(usage.totalOwnUsageGjPerSecond))
      const fit = results.filter(record => record.method === 'fit.evaluate').at(-1)!.response as HostFitResult
      // The chosen turret and its explicit target do not own any whole-ship reading.
      const inspector = page.locator('.inspector')
      await ui(inspector.locator('.attack-total [data-stat="dps.total"]')).toHaveAttribute('data-value', String(fit.stats['dps.total']))
      await ui(inspector.locator('.offense .damage-component b')).toHaveText(['—', '—', '—', '—'])
      const ship = fit.items.ship!
      for (const id of [4, 70, 600]) {
        const field = inspector.locator(`[data-ship-attribute="${id}"]`)
        if (ship[id] === undefined) await ui(field).toHaveText('—')
        else await ui(field).toHaveAttribute('data-value', String(ship[id]))
      }
      const positive = [208, 210, 211, 209].filter(id => ship[id] !== undefined && ship[id]! > 0)
      await ui(inspector.locator('.sensor-stats output')).toHaveCount(positive.length)
      for (const id of positive) {
        await ui(inspector.locator(`.sensor-stats [data-ship-attribute="${id}"]`)).toHaveAttribute('data-value', String(ship[id]))
      }
      await ui(inspector.locator('.drone-stats')).toHaveCount(fit.stats['drone.bay_m3']! > 0 ? 1 : 0)
      for (const layer of ['shield', 'armor', 'hull']) {
        for (const channel of ['em', 'thermal', 'kinetic', 'explosive']) {
          const key = `resist.${layer}.${channel}`
          const output = inspector.locator(`.defense-layer [data-stat="${key}"]`)
          if (fit.stats[key] === undefined) await ui(output).toHaveText('—')
          else await ui(output).toHaveAttribute('data-value', String(fit.stats[key]))
        }
      }
      const peak = 'shield.recharge_peak_hp_s'
      if (fit.statInfo?.[peak]?.scale === 'HP/s') {
        await ui(inspector.locator(`[data-stat="${peak}"]`)).toHaveAttribute('data-value', String(fit.stats[peak]))
      } else await ui(inspector.locator(`[data-stat="${peak}"]`)).toHaveText('—')
      await ui(page.locator('[data-derived=curve-unavailable]')).toHaveText(t('zh-CN', 'derived.curvePending'))
      const fitRequests = results.filter(record => record.method === 'fit.evaluate')
      await page.locator('#damage-application input[name=rangeMeters]').fill('1001')
      await ui(page.locator('[data-application-status]')).toHaveCount(0)
      expect((await exchanges(app)).filter(record => record.method === 'fit.evaluate')).toEqual(fitRequests)
      expect(await readFile(file, 'utf8')).toBe(saved)
      expect(await page.evaluate(() => ({ ...localStorage }))).toEqual(stored)
      await target(page)
      await ui(page.locator('[data-application-status=turret]')).toHaveText('available')
      for (const theme of ['dark', 'light']) {
        if (theme === 'light') await page.getByRole('button', { name: '☼ 日间', exact: true }).click()
        await page.locator('#capacitor-derived').screenshot({ path: join(directory, `settings-derived-native-${theme}-capacitor.png`) })
        await page.locator('#damage-application').screenshot({ path: join(directory, `settings-derived-native-${theme}-target.png`) })
        for (const section of ['offense', 'defense']) {
          await inspector.locator('.' + section).screenshot({ path: join(directory, `settings-derived-native-${theme}-${section}.png`) })
        }
      }
      await page.locator('#fit-library').click()
      await page.locator(`.library-row[data-fit-id="${JSON.parse(saved).fits[0].id}"]`).click()
      await ui(page.locator('[data-derived=curve-unavailable]')).toBeVisible()
      expect(await readFile(file, 'utf8')).toBe(saved)
      actual.first = await exchanges(app); actual.errors = errors; actual.saved = JSON.parse(saved)
      expect(errors).toEqual([])
    }, { onRecord: record => records.push(record) })
    await runOwnedElectron(() => _electron.launch({ args: ['.'], env }), async app => {
      const page = await app.firstWindow()
      await page.route('https://images.evetech.net/**', route => route.abort())
      await ui(page.locator('#editor-page h1')).toHaveText(JSON.parse(saved!).fits[0].name)
      await ui(page.locator('#engine-status')).toHaveText(t('zh-CN', 'fit.available'))
      expect(await readFile(file, 'utf8')).toBe(saved!)
      expect(await page.evaluate(() => window.fitlabPersonalFits!.list())).toEqual({ ok: true, library: JSON.parse(saved!) })
      await ui(page.locator('#damage-application input[name=signatureRadiusMeters]')).toHaveValue('')
      await ui(page.locator('[data-application-status]')).toHaveCount(0)
      await ui(page.locator('#undo')).toBeDisabled()
      actual.reopened = await page.evaluate(request => window.fitlabEngine!.evaluateFit({ ...request, includeStatInfo: true }), savedRequest!)
      expect(actual.reopened).toMatchObject({ ok: true })
    }, { onRecord: record => records.push(record) })
    expect(records).toHaveLength(2)
    for (const record of records) expect(record).toMatchObject({ forced: false, exitObserved: true, exitCode: 0, cleanupErrors: [] })
    actual.error = null
  } catch (error) { actual.error = String(error); throw error }
  finally {
    await cleanupActiveOwnedElectron()
    await writeFile(join(directory, 'actual.json'), JSON.stringify(actual, null, 2), { flag: 'wx' })
    console.info('[retained native derived Host originals]', directory)
  }
}, 90000)
