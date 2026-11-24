import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, sep } from 'node:path'
import { chromium, expect as browserExpect, type Page } from '@playwright/test'
import { expect, it } from 'vitest'
import { decodeEngineInfo, decodeFitResult, type HostReply } from '../engine/host-contract'
import type { PersonalFit, LibraryReply } from '../library/personal.svelte'
import { t } from '../i18n/keyed/messages'
import { createPersonalFit } from '../../../tests/helpers/create-personal-fit'

const require = createRequire(import.meta.url)
const { HostTransport, hostOptions } = require('../../../desktop/host-transport.cjs')
const { registerHostIpc } = require('../../../desktop/host-ipc.cjs')
const { PersonalFitLibrary, registerPersonalFitIpc } = require('../../../desktop/personal-fits.cjs')
const lock = require('../../../tools/host-artifact-lock.json')

async function openPlanManager(page: Page) {
  await page.locator('#implant-config').click()
  await page.locator('#plan-picker .loadout-manage').click()
}

// Actual pinned stdio and production persistence/UI under headless Chromium.
// The test bridge is not native preload/security/focus/pack acceptance.
it('quiet real Host loadout plan: apply, actual stats, save and reopen exact IDs', async () => {
  const transport = new HostTransport(hostOptions())
  const browser = await chromium.launch({ headless: true })
  const directory = await mkdtemp(resolve(tmpdir(), 'newfitlab-loadout-'))
  const output = resolve('test-results', 'host-catalog-localization')
  const exchanges: { method: string; params: unknown; result: unknown }[] = []
  const errors: string[] = []
  let page: Page | undefined
  const request = transport.request.bind(transport)
  transport.request = async (method: string, params: unknown) => {
    const result = await request(method, params)
    exchanges.push({ method, params: structuredClone(params), result: structuredClone(result) })
    return result
  }
  try {
    const identity = decodeEngineInfo(await transport.request('engine.info', {}))
    expect(identity).toMatchObject({ schemaVersion: lock.schemaVersion, engineVersion: lock.engineVersion,
      dataBuild: lock.dataBuild, dataSourceSha256: lock.dataSourceSha256 })
    const baseline = decodeFitResult(await transport.request('fit.evaluate', { schemaVersion: 'fit-eval-v1', hullTypeId: 587,
      modules: [], drones: [], implants: [], boosters: [], skills: { defaultLevel: 0, levels: {} } }))
    let hostInvoke!: (event: unknown, operation: string, params: unknown) => Promise<HostReply>
    let libraryInvoke!: (event: unknown, operation: string, params: unknown) => Promise<LibraryReply>
    registerHostIpc({ handle: (_channel: string, handler: typeof hostInvoke) => { hostInvoke = handler } }, transport, () => true)
    const reopenLibrary = () => registerPersonalFitIpc({ handle: (_channel: string, handler: typeof libraryInvoke) => { libraryInvoke = handler } }, new PersonalFitLibrary(directory), () => true)
    reopenLibrary()
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    page.on('pageerror', error => errors.push(error.message))
    await page.exposeFunction('actualHostCall', (operation: string, params: unknown) => hostInvoke({}, operation, params))
    await page.exposeFunction('actualLibraryCall', (operation: string, params: unknown) => libraryInvoke({}, operation, params))
    await page.addInitScript(() => {
      localStorage.setItem('fitlab-language', 'en')
      const bridge = window as unknown as {
        actualHostCall: (operation: string, params: unknown) => Promise<HostReply>
        actualLibraryCall: (operation: string, params?: unknown) => Promise<LibraryReply>
      }
      window.fitlabEngine = {
        engineInfo: () => bridge.actualHostCall('engineInfo', {}), evaluateFit: p => bridge.actualHostCall('evaluateFit', p),
        searchCatalog: p => bridge.actualHostCall('searchCatalog', p), catalogType: p => bridge.actualHostCall('catalogType', p),
        catalogCharges: p => bridge.actualHostCall('catalogCharges', p),
      }
      window.fitlabPersonalFits = {
        list: () => bridge.actualLibraryCall('list'), save: p => bridge.actualLibraryCall('save', p),
        delete: p => bridge.actualLibraryCall('delete', p), select: p => bridge.actualLibraryCall('select', p),
      }
    })
    const build = resolve('dist')
    const buildFiles = ['index.html', ...(await readdir(resolve(build, 'assets'))).map(name => `assets/${name}`)]
    const productionBuild = await Promise.all(buildFiles.map(async path => {
      const bytes = await readFile(resolve(build, path))
      return { path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
    }))
    // Loopback is a secure context for the app's crypto.randomUUID, just as the
    // real file:// Electron renderer is. Routes serve build bytes, no server.
    await page.route('http://127.0.0.1:5399/**', async route => {
      const pathname = new URL(route.request().url()).pathname
      const asset = resolve(build, '.' + (pathname === '/' ? '/index.html' : pathname))
      if (!asset.startsWith(build + sep)) { await route.abort(); return }
      await route.fulfill({ path: asset })
    })
    await page.route('https://images.evetech.net/**', route => route.abort())
    await page.goto('http://127.0.0.1:5399/#library')
    expect(await page.evaluate(() => typeof crypto.randomUUID)).toBe('function')
    await createPersonalFit(page)
    await browserExpect(page.locator('[data-stat="hp.shield"]')).toHaveAttribute('data-value', String(baseline.stats['hp.shield']))
    await openPlanManager(page)
    const dialog = page.locator('.loadout-dialog'), editor = dialog.locator('.plan-editor')
    for (const [typeId, name, kind] of [[19540, 'High-grade Snake Alpha', 'implant'], [9950, 'Standard Blue Pill Booster', 'booster']] as const) {
      await dialog.locator('.plan-browser-tabs').getByRole('button', { name: t('en', `loadouts.${kind}`), exact: true }).click()
      await dialog.getByRole('textbox', { name: t('en', 'loadouts.searchItems') }).fill(name)
      await dialog.locator(`[data-type-id="${typeId}"]`).click()
    }
    await browserExpect(editor.locator('[data-installed-type]')).toHaveCount(2)
    const rename = editor.getByRole('button', { name: t('en', 'loadouts.editName'), exact: true })
    await rename.click()
    const name = editor.getByRole('textbox', { name: t('en', 'loadouts.name'), exact: true })
    await browserExpect(name).toBeFocused()
    await name.fill('  Public fixture basic plan  ')
    await name.press('Enter')
    await browserExpect(editor.locator('.plan-name-row h2')).toHaveText('Public fixture basic plan')
    await browserExpect(rename).toBeFocused()
    await editor.getByRole('button', { name: t('en', 'characters.save'), exact: true }).click()
    await browserExpect(editor).toContainText(t('en', 'loadouts.saved'))
    await mkdir(output, { recursive: true })
    await page.screenshot({ path: resolve(output, 'loadout-real-plan.png') })
    await editor.getByRole('button', { name: t('en', 'loadouts.apply'), exact: true }).click()
    await browserExpect(dialog).not.toBeVisible()
    await page.locator('#save-fit').click()
    await browserExpect(page.locator('#save')).toHaveText(t('en', 'personal.saved'))
    const savedReply = await libraryInvoke({}, 'list', undefined)
    if (!savedReply.ok) throw new Error(savedReply.code)
    const saved: PersonalFit = savedReply.library.fits[0]!
    expect(saved.request.implants).toEqual([19540]); expect(saved.request.boosters).toEqual([9950])
    const actual = decodeFitResult(await transport.request('fit.evaluate', saved.request))
    expect(actual.stats['hp.shield']).not.toBe(baseline.stats['hp.shield'])
    expect(actual.stats['speed.max']).not.toBe(baseline.stats['speed.max'])
    expect(actual.issues.filter(i => i.severity === 'error')).toEqual([])
    await browserExpect(page.locator('[data-stat="hp.shield"]')).toHaveAttribute('data-value', String(actual.stats['hp.shield']))
    await page.screenshot({ path: resolve(output, 'loadout-real-applied.png') })
    const disk = JSON.parse(await readFile(resolve(directory, 'personal-fits.v1.json'), 'utf8'))
    expect(disk).toEqual(savedReply.library)
    reopenLibrary()
    await page.reload()
    await browserExpect(page.locator('[data-stat="hp.shield"]')).toHaveAttribute('data-value', String(actual.stats['hp.shield']))
    const reloaded = await libraryInvoke({}, 'list', undefined)
    expect(reloaded).toEqual(savedReply)
    const after = decodeFitResult(await transport.request('fit.evaluate', saved.request))
    expect(after).toEqual(actual)
    await openPlanManager(page)
    await dialog.locator('.plan-list button').click()
    await browserExpect(editor.locator('[data-installed-type]')).toHaveCount(2)
    await browserExpect(editor.locator('.plan-name-row h2')).toHaveText('Public fixture basic plan')
    await page.screenshot({ path: resolve(output, 'loadout-real-reopened.png') })
    await page.keyboard.press('Escape')
    await browserExpect(dialog).not.toBeVisible()
    const picker = page.locator('#plan-picker')
    await page.locator('#implant-config').click()
    await picker.locator('.loadout-clear').click()
    await browserExpect(picker).not.toBeVisible()
    await browserExpect(page.locator('[data-stat="hp.shield"]')).toHaveAttribute('data-value', String(baseline.stats['hp.shield']))
    await page.locator('#implant-config').click()
    await picker.getByRole('menuitemradio', { name: 'Public fixture basic plan' }).click()
    await browserExpect(picker).not.toBeVisible()
    await browserExpect(page.locator('[data-stat="hp.shield"]')).toHaveAttribute('data-value', String(actual.stats['hp.shield']))
    expect(await libraryInvoke({}, 'list', undefined)).toEqual(savedReply)
    await openPlanManager(page)
    const paste = dialog.getByRole('button', { name: t('en', 'loadouts.clipboardPaste'), exact: true })
    const savedPlans = await page.evaluate(() => localStorage.getItem('newfitlab.gui.loadouts.v1'))
    const pasteImplant = (slot: number) => paste.evaluate((origin, slot) => {
      const data = new DataTransfer()
      data.setData('text/plain', JSON.stringify({ format: 'fitlab-loadout',
        plan: { name: 'Public Host clipboard fixture', implants: [{ typeId: 19540, slot }], boosters: [] } }))
      return !origin.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    }, slot)
    const fitEvaluations = exchanges.filter(call => call.method === 'fit.evaluate').length
    expect(await pasteImplant(2)).toBe(true)
    await browserExpect(editor.locator('.plan-action-status')).toHaveText(t('en', 'loadouts.clipboardInvalid'))
    await browserExpect(editor.locator('.plan-name-row h2')).toHaveText('Public fixture basic plan')
    expect(await pasteImplant(1)).toBe(true)
    await browserExpect(editor.locator('.plan-name-row h2')).toHaveText('Public Host clipboard fixture · 副本')
    await browserExpect(editor.locator('[data-installed-type]')).toHaveCount(1)
    await browserExpect(editor.locator('[data-installed-type="19540"]')).toBeVisible()
    await browserExpect(dialog.locator('.plan-list [aria-pressed="true"]')).toHaveCount(0)
    // Exercise the renderer with canonical metadata on the pinned production bridge.
    await dialog.locator('.plan-browser-tabs').getByRole('button', { name: t('en', 'loadouts.implant'), exact: true }).click()
    await dialog.getByRole('textbox', { name: t('en', 'loadouts.searchItems') }).fill('High-grade Snake')
    const snake = dialog.locator('[data-implant-set="High-grade Snake"]')
    await browserExpect(snake).toContainText('1/6')
    await snake.press('Shift+F10')
    const fillSet = dialog.locator('.implant-set-menu').getByRole('menuitem', { name: t('en', 'loadouts.setFill'), exact: true })
    await browserExpect(fillSet).toContainText(t('en', 'loadouts.setCounts', { replace: 0, install: 5 }))
    await fillSet.press('Enter')
    await browserExpect(snake).toContainText('6/6')
    await browserExpect(editor.locator('[data-installed-type]')).toHaveCount(6)
    expect(await page.evaluate(() => localStorage.getItem('newfitlab.gui.loadouts.v1'))).toBe(savedPlans)
    expect(await libraryInvoke({}, 'list', undefined)).toEqual(savedReply)
    expect(exchanges.filter(call => call.method === 'fit.evaluate')).toHaveLength(fitEvaluations)
    expect(errors).toEqual([])
    await writeFile(resolve(output, 'loadout-real-exchanges.json'), JSON.stringify({ lock, nativeElectron: false, productionBuild,
      persistenceDirectory: directory, baseline, actual, saved: savedReply.library, exchanges }, null, 2))
    console.log('Actual fixed Host loadout readback:', { baseline: { shield: baseline.stats['hp.shield'], speed: baseline.stats['speed.max'] },
      installed: { shield: actual.stats['hp.shield'], speed: actual.stats['speed.max'] }, implants: saved.request.implants, boosters: saved.request.boosters })
  } catch (error) {
    const failure = resolve(output, 'failure-' + Date.now())
    await mkdir(failure, { recursive: true })
    await page?.screenshot({ path: resolve(failure, 'actual-state.png') }).catch(() => {})
    await writeFile(resolve(failure, 'actual-host-exchanges.json'), JSON.stringify({ lock, nativeElectron: false, errors, exchanges }, null, 2))
    console.error('Actual Host harness page errors:', errors)
    throw error
  } finally {
    try { await browser.close() } finally { transport.dispose() }
  }
}, 60000)
