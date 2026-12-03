import { expect as ui, type ElectronApplication } from '@playwright/test'
import { fixtureElectron as _electron } from '../../../tests/helpers/fixture-electron'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import fixture from '../../../reference/fixture.json'
import lock from '../../../tools/host-artifact-lock.json'
import { cleanupActiveOwnedElectron, runOwnedElectron, type TeardownRecord } from '../../../tests/helpers/owned-electron'
import { createPersonalFit } from '../../../tests/helpers/create-personal-fit'
import { decodeCatalogPage, decodeTypeInfo, unwrapHost, type FitEvalRequest } from './host-contract'
import type { HostFitResult } from './types'
import { t } from '../i18n/keyed/messages'

type Exchange = { request: FitEvalRequest; response: HostFitResult }
type Recorder = { rackExchanges: Exchange[] }
const exchanges = (app: ElectronApplication) => app.evaluate(() => (globalThis as unknown as Recorder).rackExchanges)
afterEach(cleanupActiveOwnedElectron)

it('real Host mixed-rack actions preserve passive modules, cancel quietly, undo once and save/restart the exact request', async () => {
  const output = resolve('output'); await mkdir(output, { recursive: true })
  const directory = await mkdtemp(join(output, 'rack-state-native-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_DEV_URL; delete env.FITLAB_MARKET_CONSENT
  env.FITLAB_GUI_DATA_ROOT = join(directory, 'synthetic-profile')
  const file = join(env.FITLAB_GUI_DATA_ROOT, 'newfitlab-gui/personal-fits.v1.json')
  const records: TeardownRecord[] = [], actual: Record<string, unknown> = { directory, fixedHost: lock, records }
  let saved: string | undefined, final: FitEvalRequest | undefined
  try {
    // Unmodified visible production main/preload/security; observe responses,
    // never inject a renderer API, input, capability or engine result.
    await runOwnedElectron(() => _electron.launch({ args: ['.'], env }), async app => {
      const page = await app.firstWindow(), errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.route('https://images.evetech.net/**', route => route.abort())
      await page.waitForURL(/\/dist\/desktop\.html(?:#.*)?$/, { waitUntil: 'domcontentloaded' })
      await app.evaluate((_electron, source) => {
        // Use main's built-in module access: serialized callbacks have neither
        // Vitest's SSR import helper nor a VM dynamic-import callback.
        const { createRequire } = process.getBuiltinModule('module')
        const { HostTransport } = createRequire(source)(source)
        const original = HostTransport.prototype.request
        ;(globalThis as unknown as Recorder).rackExchanges = []
        HostTransport.prototype.request = async function (method: string, params: FitEvalRequest) {
          const input = structuredClone(params), response = await original.call(this, method, params)
          if (method === 'fit.evaluate') (globalThis as unknown as Recorder).rackExchanges.push({ request: input, response: structuredClone(response) })
          return response
        }
      }, resolve('desktop/host-transport.cjs'))
      const security = await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]!
        const prefs = (win.webContents as unknown as { getLastWebPreferences(): {
          sandbox: boolean; contextIsolation: boolean; nodeIntegration: boolean
        } }).getLastWebPreferences()
        return { visible: win.isVisible(), sandbox: prefs.sandbox, contextIsolation: prefs.contextIsolation, nodeIntegration: prefs.nodeIntegration }
      })
      expect(security).toEqual({ visible: true, sandbox: true, contextIsolation: true, nodeIntegration: false })
      expect(await page.evaluate(() => ({ node: typeof (globalThis as Record<string, unknown>).require,
        process: typeof (globalThis as Record<string, unknown>).process }))).toEqual({ node: 'undefined', process: 'undefined' })
      actual.security = security
      await createPersonalFit(page, fixture.fits[0]!.shipId)
      const modules = []
      for (const [index, name] of ['1MN Afterburner I', 'Cap Recharger I'].entries()) {
        const found = decodeCatalogPage(unwrapHost(await page.evaluate(query => window.fitlabEngine!.searchCatalog({ query, prefix: false, offset: 0, limit: 500 }), name)))
        const type = found.types.find(type => type.name === name)!
        expect(type, name).toBeDefined()
        const details = decodeTypeInfo(unwrapHost(await page.evaluate(typeId => window.fitlabEngine!.catalogType({ typeId }), type.typeId)))
        expect(details.rack).toBe('med')
        expect(details.metadataStates).toContain('online')
        expect(details.metadataStates!.includes('active')).toBe(index === 0)
        modules.push(details)
        await page.locator(`.slot[data-rack="med"][data-index="${index}"] .module`).click()
        await page.locator('#search').fill(name)
        await page.locator(`#tree [data-id="${type.typeId}"]`).dblclick()
        await ui(page.locator(`.slot[data-rack="med"][data-index="${index}"] .name small`)).toHaveText('在线')
      }
      await ui(page.locator('#engine-status')).toHaveText(t('zh-CN', 'fit.available'))
      await ui.poll(async () => (await exchanges(app)).at(-1)?.request.modules.length).toBe(2)
      await page.locator('#save-fit').click()
      await ui(page.locator('#save')).toHaveText(t('zh-CN', 'personal.saved'))
      const beforeDisk = await readFile(file, 'utf8'), beforeStorage = await page.evaluate(() => ({ ...localStorage }))
      const before = await exchanges(app), request = before.at(-1)!.request
      const trigger = page.getByRole('button', { name: '中槽批量操作' }), menu = page.getByRole('menu')
      await trigger.click()
      await ui(menu.locator('.menu-title')).toHaveText('中槽整组')
      await ui(menu.locator('.menu-action-icon')).toHaveCount(6)
      await ui(menu).toHaveCSS('width', '250px')
      await ui(menu).toHaveCSS('padding', '5px')
      await ui(menu.getByRole('menuitem', { name: '超载', exact: true })).toHaveClass(/rack-overload/)
      actual.menu = await menu.evaluate(node => ({ text: node.textContent,
        width: getComputedStyle(node).width, background: getComputedStyle(node).backgroundColor }))
      await page.screenshot({ path: join(directory, 'native-rack-menu.png') })
      await page.keyboard.press('Escape')
      for (const cancel of ['escape', 'outside', 'wheel']) {
        await trigger.click()
        await ui(menu.getByRole('menuitem', { name: '启用', exact: true })).toBeEnabled()
        await ui(menu.getByRole('menuitem', { name: '关闭', exact: true })).toBeDisabled()
        if (cancel === 'escape') { await page.keyboard.press('Escape'); await ui(trigger).toBeFocused() }
        else if (cancel === 'outside') await page.locator('#search').click()
        else await page.locator('#search').dispatchEvent('wheel', { deltaY: 120 })
        await ui(menu).not.toBeVisible()
      }
      await page.waitForTimeout(250) // Include the unchanged computation debounce.
      expect(await exchanges(app)).toEqual(before)
      expect(await readFile(file, 'utf8')).toBe(beforeDisk)
      expect(await page.evaluate(() => ({ ...localStorage }))).toEqual(beforeStorage)
      await trigger.click()
      await menu.getByRole('menuitem', { name: '启用', exact: true }).click()
      final = { ...request, modules: request.modules.map(module => module.index === 0 ? { ...module, state: 'active' } : module) }
      await ui.poll(async () => (await exchanges(app)).at(-1)?.request).toEqual(final)
      await ui(page.locator('#engine-status')).toHaveText(t('zh-CN', 'fit.available'))
      expect(await exchanges(app)).toHaveLength(before.length + 1)
      expect(await readFile(file, 'utf8')).toBe(beforeDisk)
      await trigger.click()
      const active = menu.getByRole('menuitem', { name: '启用', exact: true })
      await ui(active).toBeDisabled()
      await active.evaluate(button => (button as HTMLButtonElement).click())
      await page.keyboard.press('Escape')
      expect(await exchanges(app)).toHaveLength(before.length + 1)
      await page.locator('#undo').click()
      await ui.poll(async () => (await exchanges(app)).at(-1)?.request).toEqual(request)
      await page.locator('#redo').click()
      await ui.poll(async () => (await exchanges(app)).at(-1)?.request).toEqual(final)
      await ui(page.locator('#engine-status')).toHaveText(t('zh-CN', 'fit.available'))
      const result = (await exchanges(app)).at(-1)!.response
      expect(result.issues.filter(issue => issue.severity === 'error')).toEqual([])
      expect(await page.evaluate(async request => window.fitlabEngine!.evaluateFit(request), final!)).toEqual({ ok: true, result })
      await page.locator('#save-fit').click()
      await ui(page.locator('#save')).toHaveText(t('zh-CN', 'personal.saved'))
      saved = await readFile(file, 'utf8')
      const expected = JSON.parse(beforeDisk)
      const { includeStatInfo: displayOnly, ...storedRequest } = final
      expect(displayOnly).toBe(true)
      expect(JSON.parse(saved)).toEqual({ ...expected, fits: [{ ...expected.fits[0], request: storedRequest }] })
      actual.modules = modules; actual.before = before; actual.exchanges = await exchanges(app)
      actual.saved = JSON.parse(saved); actual.errors = errors
      expect(errors).toEqual([])
      await page.screenshot({ path: join(directory, 'native-mixed-rack.png') })
    }, { onRecord: record => records.push(record) })
    await runOwnedElectron(() => _electron.launch({ args: ['.'], env }), async app => {
      const page = await app.firstWindow()
      await page.route('https://images.evetech.net/**', route => route.abort())
      await ui(page.locator('#editor-page h1')).toHaveText(JSON.parse(saved!).fits[0].name)
      await ui(page.locator('.slot[data-rack="med"][data-index="0"]')).toHaveClass(/state-active/)
      await ui(page.locator('.slot[data-rack="med"][data-index="1"] .name small')).toHaveText('在线')
      const reply = await page.evaluate(() => window.fitlabPersonalFits!.list())
      expect(reply).toEqual({ ok: true, library: JSON.parse(saved!) })
      expect(await readFile(file, 'utf8')).toBe(saved)
      const result = await page.evaluate(request => window.fitlabEngine!.evaluateFit(request), final!)
      expect(result.ok).toBe(true)
      actual.reopened = result
      await ui(page.locator('#undo')).toBeDisabled()
    }, { onRecord: record => records.push(record) })
    expect(records).toHaveLength(2)
    for (const record of records) expect(record).toMatchObject({ forced: false, exitObserved: true, exitCode: 0, cleanupErrors: [] })
    actual.error = null
  } catch (error) { actual.error = String(error); throw error }
  finally {
    await cleanupActiveOwnedElectron()
    await writeFile(join(directory, 'actual.json'), JSON.stringify(actual, null, 2), { flag: 'wx' })
    console.info('Retained mixed-rack native evidence:', directory)
  }
}, 90000)
