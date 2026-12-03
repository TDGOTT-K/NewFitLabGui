import { expect as ui, type ElectronApplication } from '@playwright/test'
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
type Recorder = { locationExchanges: Exchange[] }
const exchanges = (app: ElectronApplication) => app.evaluate(() => (globalThis as unknown as Recorder).locationExchanges)
afterEach(cleanupActiveOwnedElectron)

it('real Host equipment Details locates without editing/evaluating/writing, preserves203 then explicitly saves and restarts', async () => {
  const output = resolve('output'); await mkdir(output, { recursive: true })
  const directory = await mkdtemp(join(output, 'item-info-location-native-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_DEV_URL; delete env.FITLAB_MARKET_CONSENT
  env.FITLAB_GUI_DATA_ROOT = join(directory, 'synthetic-profile')
  const file = join(env.FITLAB_GUI_DATA_ROOT, 'newfitlab-gui/personal-fits.v1.json'), records: TeardownRecord[] = []
  const actual: Record<string, unknown> = { lock, directory, records, boundary: 'Production main/preload; real fixed Host; blocked remote icons are not image-network acceptance.' }
  let saved: string | undefined, final: FitEvalRequest | undefined
  try {
    await runOwnedElectron(() => _electron.launch({ args: ['.'], env }), async app => {
      const page = await app.firstWindow(), errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.route('https://images.evetech.net/**', route => route.abort())
      await page.waitForURL(/\/dist\/desktop\.html(?:#.*)?$/, { waitUntil: 'domcontentloaded' })
      await app.evaluate((_electron, source) => {
        const { createRequire } = process.getBuiltinModule('module'), { HostTransport } = createRequire(source)(source)
        const original = HostTransport.prototype.request
        ;(globalThis as unknown as Recorder).locationExchanges = []
        HostTransport.prototype.request = async function(method: string, params: unknown) {
          const captured = structuredClone(params), result = await original.call(this, method, params)
          ;(globalThis as unknown as Recorder).locationExchanges.push({ method, params: captured, result: structuredClone(result) }); return result
        }
      }, resolve('desktop/host-transport.cjs'))
      actual.security = await app.evaluate(({ BrowserWindow }) => {
        const window = BrowserWindow.getAllWindows()[0]!, prefs = (window.webContents as unknown as {
          getLastWebPreferences(): { sandbox: boolean; contextIsolation: boolean; nodeIntegration: boolean }
        }).getLastWebPreferences()
        return { visible: window.isVisible(), sandbox: prefs.sandbox, contextIsolation: prefs.contextIsolation, nodeIntegration: prefs.nodeIntegration }
      })
      expect(actual.security).toEqual({ visible: true, sandbox: true, contextIsolation: true, nodeIntegration: false })
      expect(await page.evaluate(() => ({ require: typeof (globalThis as Record<string, unknown>).require,
        process: typeof (globalThis as Record<string, unknown>).process }))).toEqual({ require: 'undefined', process: 'undefined' })
      await createPersonalFit(page, fixture.fits[0]!.shipId)
      await page.locator('#search').fill('200mm AutoCannon II')
      await page.locator('#tree [data-id="2889"]').dblclick(); await page.mouse.move(1400, 80)
      const evaluations = async () => (await exchanges(app)).filter(entry => entry.method === 'fit.evaluate')
      await ui.poll(async () => ((await evaluations()).at(-1)?.params as FitEvalRequest)?.modules.map(module => module.typeId)).toEqual([2889])
      await ui(page.locator('#engine-status')).toHaveText(t('zh-CN', 'fit.available'))
      final = (await evaluations()).at(-1)!.params as FitEvalRequest
      await page.locator('#save-fit').click(); await ui(page.locator('#save')).toHaveText(t('zh-CN', 'personal.saved'))
      saved = await readFile(file, 'utf8')
      const stages = []
      for (const theme of ['dark', 'light']) {
        if (theme === 'light') await page.getByRole('button', { name: '☼ 日间', exact: true }).click()
        const module = page.locator('.slot[data-rack="high"][data-index="0"] .module')
        await module.click({ button: 'right' }); await page.getByRole('menuitem', { name: t('zh-CN', 'slots.showInfo'), exact: true }).click()
        await ui(page.locator('#info-window')).toHaveAttribute('data-source', 'engine')
        await ui(page.locator('#info-window h2')).toContainText('200mm')
        await page.locator('#search').fill('no-matching-location-fixture')
        await page.getByRole('button', { name: t('zh-CN', 'slots.cargoBay'), exact: true }).click()
        await ui(page.locator('#filter button')).toBeVisible()
        const beforeFits = await evaluations(), beforeStorage = await page.evaluate(() => ({ ...localStorage }))
        await page.locator('#info-title').click()
        const row = page.locator('#tree [data-id="2889"]')
        await ui(row).toBeFocused(); await ui(row).toHaveClass(/located/)
        await ui(page.locator('#search')).toHaveValue(''); await ui(page.locator('#filter button')).toHaveCount(0)
        await ui(page.locator('#info-window')).toBeVisible()
        expect(await evaluations()).toEqual(beforeFits)
        expect(await readFile(file, 'utf8')).toBe(saved)
        expect(await page.evaluate(() => ({ ...localStorage }))).toEqual(beforeStorage)
        await page.screenshot({ path: join(directory, `native-located-${theme}.png`) })
        await page.locator('#info-title').focus(); await page.locator('#info-title').press('Enter'); await ui(row).toBeFocused()
        expect(await evaluations()).toEqual(beforeFits)
        const selectedSlot = page.locator('.slot[data-rack="high"][data-index="2"]')
        // The non-modal Details window may cover this slot; use its real keyboard handler.
        await selectedSlot.locator('.module').focus(); await selectedSlot.locator('.module').press('Enter')
        await ui(selectedSlot).toHaveClass(/selected/)
        await page.locator('#info-title').click(); await ui(row).toBeFocused()
        await ui(selectedSlot).toHaveClass(/selected/); await ui(page.locator('#filter button')).toHaveCount(0)
        expect(await evaluations()).toEqual(beforeFits)
        expect(await readFile(file, 'utf8')).toBe(saved)
        stages.push({ theme, title: await page.locator('#info-title').innerText(), evaluations: beforeFits.length, diskUnchanged: true })
        await page.keyboard.press('Escape'); await ui(module).toBeFocused()
      }
      // Existing203 still dismisses details on actual input change; navigation added no history.
      await page.locator('.slot[data-rack="high"][data-index="0"] .module').click({ button: 'right' })
      await page.getByRole('menuitem', { name: t('zh-CN', 'slots.showInfo'), exact: true }).click()
      await page.locator('#undo').click(); await ui(page.locator('#info-window')).toHaveCount(0)
      await ui.poll(async () => ((await evaluations()).at(-1)?.params as FitEvalRequest)?.modules).toEqual([])
      await page.locator('#redo').click(); await ui.poll(async () => (await evaluations()).at(-1)?.params).toEqual(final)
      await ui(page.locator('#engine-status')).toHaveText(t('zh-CN', 'fit.available'))
      expect(await readFile(file, 'utf8')).toBe(saved)
      await page.locator('#save-fit').click(); await ui(page.locator('#save')).toHaveText(t('zh-CN', 'personal.saved'))
      saved = await readFile(file, 'utf8')
      // Main's Host client requests response metadata without persisting that RPC option.
      const { includeStatInfo, ...persistedRequest } = final
      expect(includeStatInfo).toBe(true)
      expect(JSON.parse(saved).fits[0].request).toEqual(persistedRequest)
      expect(errors).toEqual([])
      actual.stages = stages; actual.exchanges = await exchanges(app); actual.errors = errors; actual.saved = JSON.parse(saved)
    }, { onRecord: record => records.push(record) })
    await runOwnedElectron(() => _electron.launch({ args: ['.'], env }), async app => {
      const page = await app.firstWindow(); await page.route('https://images.evetech.net/**', route => route.abort())
      await ui(page.locator('#editor-page h1')).toHaveText(JSON.parse(saved!).fits[0].name)
      await ui(page.locator('.slot[data-rack="high"][data-index="0"] .name')).toContainText('200mm')
      expect(await readFile(file, 'utf8')).toBe(saved)
      expect(await page.evaluate(() => window.fitlabPersonalFits!.list())).toEqual({ ok: true, library: JSON.parse(saved!) })
      await ui(page.locator('#undo')).toBeDisabled()
      actual.reopened = await page.evaluate(request => window.fitlabEngine!.evaluateFit(request), final!)
      expect(actual.reopened).toMatchObject({ ok: true })
    }, { onRecord: record => records.push(record) })
    expect(records).toHaveLength(2)
    for (const record of records) expect(record).toMatchObject({ forced: false, exitObserved: true, exitCode: 0, cleanupErrors: [] })
    actual.error = null
  } catch (error) { actual.error = String(error); throw error }
  finally { await cleanupActiveOwnedElectron(); await writeFile(join(directory, 'actual.json'), JSON.stringify(actual, null, 2), { flag: 'wx' }); console.info('Retained location native evidence:', directory) }
}, 90000)
