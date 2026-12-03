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
type Recorder = { rackAmmoExchanges: Exchange[] }
const exchanges = (app: ElectronApplication) => app.evaluate(() => (globalThis as unknown as Recorder).rackAmmoExchanges)
afterEach(cleanupActiveOwnedElectron)

it('real Host rack ammo-only removal cancels without RPC/write, preserves modules, undoes once and explicitly saves/restarts', async () => {
  const output = resolve('output'); await mkdir(output, { recursive: true })
  const directory = await mkdtemp(join(output, 'rack-ammo-native-'))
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
      // Observe actual main requests/responses; never substitute a capability or result.
      await app.evaluate((_electron, source) => {
        const { createRequire } = process.getBuiltinModule('module')
        const { HostTransport } = createRequire(source)(source), original = HostTransport.prototype.request
        ;(globalThis as unknown as Recorder).rackAmmoExchanges = []
        HostTransport.prototype.request = async function (method: string, params: FitEvalRequest) {
          const request = structuredClone(params), response = await original.call(this, method, params)
          if (method === 'fit.evaluate') (globalThis as unknown as Recorder).rackAmmoExchanges.push({ request, response: structuredClone(response) })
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
      const identities = []
      for (let index = 0; index < 2; index++) {
        const found = decodeCatalogPage(unwrapHost(await page.evaluate(() => window.fitlabEngine!.searchCatalog({ query: '200mm AutoCannon II', prefix: false, offset: 0, limit: 500 }))))
        const type = found.types.find(type => type.name === '200mm AutoCannon II')!
        expect(type).toBeDefined()
        const details = decodeTypeInfo(unwrapHost(await page.evaluate(typeId => window.fitlabEngine!.catalogType({ typeId }), type.typeId)))
        expect(details.rack).toBe('high'); identities.push(details)
        const slot = page.locator(`.slot[data-rack="high"][data-index="${index}"]`)
        await slot.locator('.module').click(); await page.locator('#search').fill(type.name)
        await page.locator(`#tree [data-id="${type.typeId}"]`).dblclick()
        await ui(slot.locator('.name small')).toHaveText('在线')
        await slot.locator('.module').click({ button: 'right' })
        await page.getByRole('menuitem', { name: index === 0 ? '激活' : '离线', exact: true }).click()
        await slot.locator('.ammo').click(); await page.locator('#search').fill('Hail S')
        await page.locator('#tree [data-id="12608"]').dblclick()
        await ui(slot.locator('.ammo')).toContainText('冰雹')
      }
      await ui(page.locator('#engine-status')).toHaveText(t('zh-CN', 'fit.available'))
      await page.locator('#save-fit').click(); await ui(page.locator('#save')).toHaveText(t('zh-CN', 'personal.saved'))
      const beforeDisk = await readFile(file, 'utf8'), beforeStorage = await page.evaluate(() => ({ ...localStorage }))
      const before = await exchanges(app), request = before.at(-1)!.request
      expect(request.modules.map(m => [m.state, m.chargeTypeId])).toEqual([['active', 12608], ['offline', 12608]])
      const trigger = page.getByRole('button', { name: '高槽批量操作' }), menu = page.getByRole('menu')
      for (const cancel of ['escape', 'outside', 'wheel']) {
        await trigger.click(); await ui(menu.getByRole('menuitem', { name: '卸载弹药', exact: true })).toBeEnabled()
        if (cancel === 'escape') { await page.keyboard.press('Escape'); await ui(trigger).toBeFocused() }
        if (cancel === 'outside') await page.locator('#search').click()
        if (cancel === 'wheel') await page.locator('#search').dispatchEvent('wheel', { deltaY: 120 })
        await ui(menu).not.toBeVisible()
      }
      await page.waitForTimeout(250) // Include the unchanged computation debounce.
      expect(await exchanges(app)).toEqual(before)
      expect(await readFile(file, 'utf8')).toBe(beforeDisk)
      expect(await page.evaluate(() => ({ ...localStorage }))).toEqual(beforeStorage)
      await trigger.click(); await menu.getByRole('menuitem', { name: '卸载弹药', exact: true }).click()
      final = { ...request, modules: request.modules.map(({ chargeTypeId: _ammo, ...module }) => module) }
      await ui.poll(async () => (await exchanges(app)).at(-1)?.request).toEqual(final)
      expect(await exchanges(app)).toHaveLength(before.length + 1)
      expect(await readFile(file, 'utf8')).toBe(beforeDisk)
      await trigger.click()
      const action = menu.getByRole('menuitem', { name: '卸载弹药', exact: true })
      await ui(action).toBeDisabled(); await action.evaluate(b => (b as HTMLButtonElement).click())
      await page.keyboard.press('Escape'); expect(await exchanges(app)).toHaveLength(before.length + 1)
      await page.locator('#undo').click(); await ui.poll(async () => (await exchanges(app)).at(-1)?.request).toEqual(request)
      await page.locator('#redo').click(); await ui.poll(async () => (await exchanges(app)).at(-1)?.request).toEqual(final)
      const result = (await exchanges(app)).at(-1)!.response
      expect(result.issues.filter(i => i.severity === 'error')).toEqual([])
      expect(await page.evaluate(request => window.fitlabEngine!.evaluateFit(request), final!)).toEqual({ ok: true, result })
      await page.locator('#save-fit').click(); await ui(page.locator('#save')).toHaveText(t('zh-CN', 'personal.saved'))
      saved = await readFile(file, 'utf8')
      const expected = JSON.parse(beforeDisk)
      const { includeStatInfo: displayOnly, ...storedRequest } = final
      expect(displayOnly).toBe(true)
      expect(JSON.parse(saved)).toEqual({ ...expected, fits: [{ ...expected.fits[0], request: storedRequest }] })
      actual.identities = identities; actual.before = before; actual.exchanges = await exchanges(app)
      actual.saved = JSON.parse(saved); actual.errors = errors; expect(errors).toEqual([])
      await trigger.click(); await ui(action).toBeDisabled()
      await page.screenshot({ path: join(directory, 'native-rack-ammo-unloaded.png') })
      await page.keyboard.press('Escape')
    }, { onRecord: record => records.push(record) })
    await runOwnedElectron(() => _electron.launch({ args: ['.'], env }), async app => {
      const page = await app.firstWindow()
      await page.route('https://images.evetech.net/**', route => route.abort())
      await ui(page.locator('#editor-page h1')).toHaveText(JSON.parse(saved!).fits[0].name)
      const reply = await page.evaluate(() => window.fitlabPersonalFits!.list())
      expect(reply).toEqual({ ok: true, library: JSON.parse(saved!) })
      expect(await readFile(file, 'utf8')).toBe(saved)
      actual.reopened = await page.evaluate(request => window.fitlabEngine!.evaluateFit(request), final!)
      expect(actual.reopened).toMatchObject({ ok: true })
      await ui(page.locator('#undo')).toBeDisabled()
      await page.getByRole('button', { name: '高槽批量操作' }).click()
      await ui(page.getByRole('menuitem', { name: '卸载弹药', exact: true })).toBeDisabled()
      await page.keyboard.press('Escape')
    }, { onRecord: record => records.push(record) })
    expect(records).toHaveLength(2)
    for (const record of records) expect(record).toMatchObject({ forced: false, exitObserved: true, exitCode: 0, cleanupErrors: [] })
    actual.error = null
  } catch (error) { actual.error = String(error); throw error }
  finally {
    await cleanupActiveOwnedElectron()
    await writeFile(join(directory, 'actual.json'), JSON.stringify(actual, null, 2), { flag: 'wx' })
    console.info('Retained rack ammo native evidence:', directory)
  }
}, 90000)
