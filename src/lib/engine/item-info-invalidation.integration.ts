import { expect as ui, type ElectronApplication, type Page } from '@playwright/test'
import { fixtureElectron as _electron } from '../../../tests/helpers/fixture-electron'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import fixture from '../../../reference/fixture.json'
import lock from '../../../tools/host-artifact-lock.json'
import { createPersonalFit } from '../../../tests/helpers/create-personal-fit'
import { cleanupActiveOwnedElectron, runOwnedElectron, type TeardownRecord } from '../../../tests/helpers/owned-electron'
import type { FitEvalRequest } from './host-contract'
import { t } from '../i18n/keyed/messages'

type Exchange = { method: string; params: unknown; result: unknown }
type Recorder = { infoExchanges: Exchange[] }
const exchanges = (app: ElectronApplication) => app.evaluate(() => (globalThis as unknown as Recorder).infoExchanges)
const fits = async (app: ElectronApplication) => (await exchanges(app)).filter(entry => entry.method === 'fit.evaluate')
async function showRequirements(page: Page) {
  await page.locator('#ship').click({ button: 'right' })
  await page.getByRole('menuitem', { name: t('zh-CN', 'inspector.showInfo'), exact: true }).click()
  const panel = page.locator('#info-window')
  await ui(panel).toHaveAttribute('data-source', 'engine')
  await panel.getByRole('button', { name: t('zh-CN', 'itemInfo.tabRequirements'), exact: true }).click()
  await ui(panel.locator('.info-requirements')).toHaveAttribute('data-requirements-state', 'available')
  await ui(panel.locator('[data-skill-id="3329"] b')).toHaveText('I')
}
afterEach(cleanupActiveOwnedElectron)

it('real Host successful Item Info retires on edit/undo/redo without extra mutations or writes, then saves and restarts', async () => {
  const output = resolve('output'); await mkdir(output, { recursive: true })
  const directory = await mkdtemp(join(output, 'item-info-invalidation-native-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_DEV_URL; delete env.FITLAB_MARKET_CONSENT
  env.FITLAB_GUI_DATA_ROOT = join(directory, 'synthetic-profile')
  const file = join(env.FITLAB_GUI_DATA_ROOT, 'newfitlab-gui/personal-fits.v1.json')
  const records: TeardownRecord[] = [], actual: Record<string, unknown> = { directory, fixedHost: lock, records }
  let saved: string | undefined, final: FitEvalRequest | undefined
  try {
    await runOwnedElectron(() => _electron.launch({ args: ['.'], env }), async app => {
      const page = await app.firstWindow(), errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.route('https://images.evetech.net/**', route => route.abort())
      await page.waitForURL(/\/dist\/desktop\.html(?:#.*)?$/, { waitUntil: 'domcontentloaded' })
      await app.evaluate((_electron, source) => {
        const { createRequire } = process.getBuiltinModule('module')
        const { HostTransport } = createRequire(source)(source)
        const original = HostTransport.prototype.request
        ;(globalThis as unknown as Recorder).infoExchanges = []
        HostTransport.prototype.request = async function (method: string, params: unknown) {
          const captured = structuredClone(params), result = await original.call(this, method, params)
          ;(globalThis as unknown as Recorder).infoExchanges.push({ method, params: captured, result: structuredClone(result) })
          return result
        }
      }, resolve('desktop/host-transport.cjs'))
      const security = await app.evaluate(({ BrowserWindow }) => {
        const window = BrowserWindow.getAllWindows()[0]!
        const prefs = (window.webContents as unknown as { getLastWebPreferences(): {
          sandbox: boolean; contextIsolation: boolean; nodeIntegration: boolean
        } }).getLastWebPreferences()
        return { visible: window.isVisible(), sandbox: prefs.sandbox, contextIsolation: prefs.contextIsolation, nodeIntegration: prefs.nodeIntegration }
      })
      expect(security).toEqual({ visible: true, sandbox: true, contextIsolation: true, nodeIntegration: false })
      expect(await page.evaluate(() => ({ require: typeof (globalThis as Record<string, unknown>).require,
        process: typeof (globalThis as Record<string, unknown>).process }))).toEqual({ require: 'undefined', process: 'undefined' })
      actual.security = security
      await createPersonalFit(page, fixture.fits[0]!.shipId)
      await page.locator('#search').fill('200mm AutoCannon II')
      await page.locator('#tree [data-id="2889"]').dblclick()
      await page.mouse.move(1400, 80) // Leave/cancel the existing noncommitting preview.
      await ui.poll(async () => ((await fits(app)).at(-1)?.params as FitEvalRequest)?.modules.map(module => module.typeId)).toEqual([2889])
      await ui(page.locator('#engine-status')).toHaveText(t('zh-CN', 'fit.available'))
      final = (await fits(app)).at(-1)!.params as FitEvalRequest
      await page.locator('#save-fit').click()
      await ui(page.locator('#save')).toHaveText(t('zh-CN', 'personal.saved'))
      const beforeDisk = await readFile(file, 'utf8'), beforeFits = await fits(app)
      const beforeStorage = await page.evaluate(() => ({ ...localStorage }))
      // Check raw final values against this exact committed Host reply, including
      // cycle time in attribute units rather than a derived seconds statistic.
      const committed = beforeFits.at(-1)!.result as import('./types').FitResult
      const checkFinal = async (path: string, id: number) => {
        const value = committed.items[path]![id]!
        expect(Number.isFinite(value)).toBe(true)
        const reading = page.locator(`#info-window [data-item-path="${path}"] [data-attribute-id="${id}"] dd`)
        await ui(reading).toContainText(value.toLocaleString('zh-CN', { maximumSignificantDigits: 21 }))
      }
      const gun = page.locator('.slot[data-rack="high"][data-index="0"] .module')
      await gun.click({ button: 'right' })
      await page.getByRole('menuitem', { name: t('zh-CN', 'slots.showInfo'), exact: true }).click()
      await checkFinal('high:0', 51)
      await page.keyboard.press('Escape')
      await ui(gun).toBeFocused()
      await showRequirements(page)
      await page.locator('#info-window [data-info-tab="computed"]').click()
      await checkFinal('ship', 37)
      await page.locator('#info-window [data-info-tab="requirements"]').click()
      await page.screenshot({ path: join(directory, 'native-success-dark.png') })
      // A foreground menu cancellation does not invalidate details or the fit.
      await page.locator('#ship').click({ button: 'right' }); await page.keyboard.press('Escape')
      await ui(page.locator('#info-window')).toBeVisible()
      await page.keyboard.press('Escape')
      await ui(page.locator('#ship')).toBeFocused()
      expect(await fits(app)).toEqual(beforeFits)
      expect(await readFile(file, 'utf8')).toBe(beforeDisk)
      expect(await page.evaluate(() => ({ ...localStorage }))).toEqual(beforeStorage)

      const stages = []
      for (const action of ['undo', 'redo', 'remove', 'undo'] as const) {
        await showRequirements(page)
        const before = await fits(app)
        if (action === 'remove') {
          const module = page.locator('.slot[data-rack="high"][data-index="0"] .module')
          await module.focus(); await module.press('Delete')
        } else await page.locator(`#${action}`).click()
        await ui(page.locator('#info-window')).toHaveCount(0)
        await ui(page.locator('#ship')).toBeFocused()
        const expected = { ...final, modules: action === 'remove' || stages.length === 0 ? [] : final.modules }
        await ui.poll(async () => (await fits(app)).at(-1)?.params).toEqual(expected)
        await ui(page.locator('#engine-status')).toHaveText(t('zh-CN', 'fit.available'))
        expect(await fits(app)).toHaveLength(before.length + 1)
        expect(await readFile(file, 'utf8')).toBe(beforeDisk)
        stages.push({ action, exchange: (await fits(app)).at(-1), focus: 'ship', infoVisible: false })
      }
      await page.locator('#save-fit').click()
      await ui(page.locator('#save')).toHaveText(t('zh-CN', 'personal.saved'))
      saved = await readFile(file, 'utf8')
      const { includeStatInfo: displayOnly, ...storedRequest } = final!
      expect(displayOnly).toBe(true)
      expect(JSON.parse(saved).fits[0].request).toEqual(storedRequest)
      // Justified light-theme success view; no new calculation merely to show it.
      await page.getByRole('button', { name: '☼ 日间', exact: true }).click()
      await showRequirements(page)
      await ui(page.locator('html')).toHaveClass(/light/)
      await page.screenshot({ path: join(directory, 'native-success-light.png') })
      await page.keyboard.press('Escape')
      expect(errors).toEqual([])
      actual.stages = stages; actual.exchanges = await exchanges(app); actual.errors = errors; actual.saved = JSON.parse(saved)
    }, { onRecord: record => records.push(record) })
    await runOwnedElectron(() => _electron.launch({ args: ['.'], env }), async app => {
      const page = await app.firstWindow()
      await page.route('https://images.evetech.net/**', route => route.abort())
      await ui(page.locator('#editor-page h1')).toHaveText(JSON.parse(saved!).fits[0].name)
      await ui(page.locator('.slot[data-rack="high"][data-index="0"] .name')).toContainText('200mm')
      expect(await page.evaluate(() => window.fitlabPersonalFits!.list())).toEqual({ ok: true, library: JSON.parse(saved!) })
      expect(await readFile(file, 'utf8')).toBe(saved)
      await showRequirements(page)
      await page.keyboard.press('Escape')
      await ui(page.locator('#ship')).toBeFocused()
      await ui(page.locator('#undo')).toBeDisabled()
      actual.reopened = await page.evaluate(request => window.fitlabEngine!.evaluateFit(request), final!)
      expect(actual.reopened).toMatchObject({ ok: true })
    }, { onRecord: record => records.push(record) })
    expect(records).toHaveLength(2)
    for (const record of records) expect(record).toMatchObject({ forced: false, exitObserved: true, exitCode: 0, cleanupErrors: [] })
    actual.error = null
  } catch (error) { actual.error = String(error); throw error }
  finally {
    await cleanupActiveOwnedElectron()
    await writeFile(join(directory, 'actual.json'), JSON.stringify(actual, null, 2), { flag: 'wx' })
    console.info('Retained Item Info invalidation native evidence:', directory)
  }
}, 90000)
