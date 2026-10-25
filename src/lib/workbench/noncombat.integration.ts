import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, sep } from 'node:path'
import { chromium, expect as browserExpect, type Page } from '@playwright/test'
import { expect, it } from 'vitest'
import { decodeEngineInfo, decodeFitResult, decodeTypeInfo, type HostReply } from '../engine/host-contract'
import type { LibraryReply } from '../library/personal.svelte'
import { CHARACTER_KEY, type GuiCharacter } from '../characters/model'
import { decodeFitCodes } from '../share/codec'
import { splitCodes } from '../share/frames'
import { t } from '../i18n/keyed/messages'

const require = createRequire(import.meta.url)
const { HostTransport, hostOptions } = require('../../../desktop/host-transport.cjs')
const { registerHostIpc } = require('../../../desktop/host-ipc.cjs')
const { PersonalFitLibrary, registerPersonalFitIpc } = require('../../../desktop/personal-fits.cjs')
const lock = require('../../../tools/host-artifact-lock.json')
const person: GuiCharacter = { id: 'combined-manual', name: 'Combined local pilot', folder: '',
  profile: { defaultLevel: 0, levels: { 3300: 0, 3311: 3, 3329: 1 } } }

// One continuous production UI flow, with real stdio and production IPC/persistence
// handlers. The injected test bridge is NOT native preload/focus/fullpack proof.
it('quiet combined noncombat flow uses fixed Host for pilot equipment loadout details persistence and supported share', async () => {
  const transport = new HostTransport(hostOptions()), browser = await chromium.launch({ headless: true })
  const directory = await mkdtemp(resolve(tmpdir(), 'newfitlab-combined-'))
  const output = resolve('test-results/noncombat-real-host')
  const exchanges: { method: string; params: unknown; result: unknown }[] = [], errors: string[] = []
  const request = transport.request.bind(transport)
  transport.request = async (method: string, params: unknown) => {
    const result = await request(method, params)
    exchanges.push({ method, params: structuredClone(params), result: structuredClone(result) })
    return result
  }
  let page: Page | undefined
  try {
    expect(decodeEngineInfo(await transport.request('engine.info', {}))).toMatchObject({
      schemaVersion: lock.schemaVersion, engineVersion: lock.engineVersion,
      dataBuild: lock.dataBuild, dataSourceSha256: lock.dataSourceSha256,
    })
    let hostInvoke!: (event: unknown, operation: string, params: unknown) => Promise<HostReply>
    let libraryInvoke!: (event: unknown, operation: string, params: unknown) => Promise<LibraryReply>
    registerHostIpc({ handle: (_channel: string, handler: typeof hostInvoke) => { hostInvoke = handler } }, transport, () => true)
    const reopenLibrary = () => registerPersonalFitIpc({ handle: (_channel: string, handler: typeof libraryInvoke) => {
      libraryInvoke = handler
    } }, new PersonalFitLibrary(directory), () => true)
    reopenLibrary()
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    page.on('pageerror', error => errors.push(error.message))
    await page.exposeFunction('actualHostCall', (operation: string, params: unknown) => hostInvoke({}, operation, params))
    await page.exposeFunction('actualLibraryCall', (operation: string, params: unknown) => libraryInvoke({}, operation, params))
    await page.addInitScript(({ key, person }) => {
      localStorage.setItem('fitlab-language', 'en')
      if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify({ characters: [person], folders: [] }))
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
    }, { key: CHARACTER_KEY, person })
    const build = resolve('dist')
    const buildFiles = ['index.html', ...(await readdir(resolve(build, 'assets'))).map(name => `assets/${name}`)]
    const productionBuild = await Promise.all(buildFiles.map(async path => {
      const bytes = await readFile(resolve(build, path))
      return { path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
    }))
    await page.route('http://127.0.0.1:5399/**', async route => {
      const pathname = new URL(route.request().url()).pathname
      const asset = resolve(build, '.' + (pathname === '/' ? '/index.html' : pathname))
      if (!asset.startsWith(build + sep)) { await route.abort(); return }
      await route.fulfill({ path: asset })
    })
    await page.route('https://images.evetech.net/**', route => route.abort())
    await page.goto('http://127.0.0.1:5399/#library')
    await page.locator('#new-personal-fit').click()
    await page.getByRole('textbox', { name: t('en', 'personal.search') }).fill('Rifter')
    await page.locator('[data-ship-id="587"]').click()
    await browserExpect(page.locator('#engine-status')).toHaveText(t('en', 'fit.available'))
    await page.locator('#pilot').click()
    await page.locator(`[data-pilot-id="${person.id}"]`).click()
    await browserExpect(page.locator('#pilot')).toHaveAttribute('title', person.name)
    const gun = decodeTypeInfo(await transport.request('catalog.type', { typeId: 2889 }))
    await page.locator('#search').fill(gun.type.name)
    await page.locator('#tree [data-id="2889"]').dblclick()
    await browserExpect(page.locator('[data-fitted-type-id="2889"]')).toBeVisible()
    // The reference is a returned Host result for the same pilot + actual module.
    const equipped = decodeFitResult(await transport.request('fit.evaluate', { schemaVersion: 'fit-eval-v1',
      hullTypeId: 587, modules: [{ rack: 'high', index: 0, typeId: 2889, state: 'online' }],
      drones: [], implants: [], boosters: [], skills: person.profile }))
    await browserExpect(page.locator('[data-stat="hp.shield"]')).toHaveAttribute('data-value', String(equipped.stats['hp.shield']))
    await mkdir(output, { recursive: true })
    await page.screenshot({ path: resolve(output, '01-pilot-equipment.png') })
    await page.locator('#implant-config').click()
    const dialog = page.locator('.loadout-dialog'), editor = dialog.locator('.plan-editor')
    for (const [typeId, name] of [[19540, 'High-grade Snake Alpha'], [9950, 'Standard Blue Pill Booster']] as const) {
      await dialog.getByRole('textbox', { name: t('en', 'loadouts.searchItems') }).fill(name)
      await dialog.locator(`[data-type-id="${typeId}"]`).click()
    }
    await editor.getByRole('textbox', { name: t('en', 'loadouts.name'), exact: true }).fill('Combined public fixture plan')
    await editor.getByRole('button', { name: t('en', 'characters.save'), exact: true }).click()
    await browserExpect(editor).toContainText(t('en', 'loadouts.saved'))
    await editor.getByRole('button', { name: t('en', 'loadouts.apply'), exact: true }).click()
    await browserExpect(dialog).not.toBeVisible()
    await page.locator('#save-fit').click()
    await browserExpect(page.locator('#save')).toHaveText(t('en', 'personal.saved'))
    const savedReply = await libraryInvoke({}, 'list', undefined)
    if (!savedReply.ok) throw new Error(savedReply.code)
    expect(savedReply.library.fits).toHaveLength(1)
    const saved = savedReply.library.fits[0]!
    expect(saved).toMatchObject({ characterId: person.id, characterName: person.name,
      request: { hullTypeId: 587, modules: [{ typeId: 2889, rack: 'high', index: 0, state: 'online' }],
        skills: person.profile, implants: [19540], boosters: [9950] } })
    const actual = decodeFitResult(await transport.request('fit.evaluate', saved.request))
    expect(actual.issues.filter(i => i.severity === 'error')).toEqual([])
    expect(actual.stats['hp.shield']).not.toBe(equipped.stats['hp.shield'])
    expect(actual.stats['speed.max']).not.toBe(equipped.stats['speed.max'])
    for (const key of ['hp.shield', 'speed.max', 'cpu.used', 'pg.used']) {
      expect(Number.isFinite(actual.stats[key])).toBe(true)
      await browserExpect(page.locator(`[data-stat="${key}"]`)).toHaveAttribute('data-value', String(actual.stats[key]))
    }
    await page.screenshot({ path: resolve(output, '02-loadout-actual-values.png') })
    await page.locator('[data-fitted-type-id="2889"]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: t('en', 'slots.showInfo'), exact: true }).click()
    const panel = page.locator('#info-window'), pane = panel.locator('.info-requirements')
    await panel.getByRole('button', { name: t('en', 'itemInfo.tabRequirements'), exact: true }).click()
    await browserExpect(panel).toHaveAttribute('data-source', 'engine')
    expect(gun.requiredSkills.length).toBeGreaterThan(0)
    await browserExpect(pane.locator('tbody tr')).toHaveCount(gun.requiredSkills.length)
    for (const skill of gun.requiredSkills) {
      const metadata = decodeTypeInfo(await transport.request('catalog.type', { typeId: skill.skillTypeId }))
      const row = pane.locator(`[data-skill-id="${skill.skillTypeId}"]`)
      await browserExpect(row).toHaveAttribute('data-required-level', String(skill.level))
      await browserExpect(row.locator('td').first()).toContainText(metadata.type.name)
    }
    await page.screenshot({ path: resolve(output, '03-required-skills.png') })
    await page.keyboard.press('Escape')
    expect(JSON.parse(await readFile(resolve(directory, 'personal-fits.v1.json'), 'utf8'))).toEqual(savedReply.library)
    // Fresh disk-backed library instance and renderer reload, not an in-memory echo.
    reopenLibrary(); await page.reload()
    await browserExpect(page.locator('#pilot')).toHaveAttribute('title', person.name)
    await browserExpect(page.locator('[data-fitted-type-id="2889"]')).toBeVisible()
    await browserExpect(page.locator('[data-stat="hp.shield"]')).toHaveAttribute('data-value', String(actual.stats['hp.shield']))
    expect(await libraryInvoke({}, 'list', undefined)).toEqual(savedReply)
    await page.screenshot({ path: resolve(output, '04-saved-reopened.png') })
    await page.locator('#export-fit').click()
    const share = page.locator('.share-dialog[open]'), code = share.locator('textarea')
    await browserExpect(share.getByRole('status')).toHaveText(t('en', 'share.errorExportUnsupported'))
    await browserExpect(code).toHaveValue('')
    await page.screenshot({ path: resolve(output, '05-share-explicit-boundary.png') })
    await page.keyboard.press('Escape')
    // Explicit supported variant: clear loadout in the UI, retain the saved full
    // fitting unchanged, and preserve default-0 explicit skill levels in EVF2.
    await page.locator('#implant-config').click()
    await dialog.getByRole('button', { name: t('en', 'loadouts.new'), exact: true }).click()
    await editor.getByRole('textbox', { name: t('en', 'loadouts.name'), exact: true }).fill('Explicit empty share plan')
    await editor.getByRole('button', { name: t('en', 'characters.save'), exact: true }).click()
    await browserExpect(editor).toContainText(t('en', 'loadouts.saved'))
    await editor.getByRole('button', { name: t('en', 'loadouts.apply'), exact: true }).click()
    await browserExpect(dialog).not.toBeVisible()
    await page.locator('#export-fit').click()
    await browserExpect(share.getByRole('status')).toHaveText(t('en', 'share.exportGenerated'))
    const codes = await code.inputValue(), decoded = await decodeFitCodes(splitCodes(codes))
    expect(decoded).toMatchObject({ format: 'EVF2', hullTypeId: 587, pilot: person.name, levels: person.profile.levels,
      slots: [{ rack: 'high', index: 0, typeId: 2889, state: 'online', chargeTypeId: null }], drones: [], cargo: [] })
    expect(await libraryInvoke({}, 'list', undefined)).toEqual(savedReply)
    await page.screenshot({ path: resolve(output, '06-supported-share.png') })
    await page.keyboard.press('Escape')
    await page.locator('#undo').click() // Restore the full saved fitting before importing a separate share.
    await browserExpect(page.locator('[data-stat="hp.shield"]')).toHaveAttribute('data-value', String(actual.stats['hp.shield']))
    await page.locator('#fit-library').click()
    await page.locator('#import-fit-image').click()
    const importer = page.getByRole('dialog', { name: t('en', 'share.importTitle'), exact: true })
    await importer.locator('textarea').fill(codes)
    await importer.getByRole('button', { name: t('en', 'share.parse'), exact: true }).click()
    await browserExpect(importer.locator('[data-share-counts]')).toBeVisible()
    await importer.getByRole('button', { name: t('en', 'personal.import'), exact: true }).click()
    await browserExpect(importer).not.toBeVisible()
    await browserExpect(page.locator('[data-fitted-type-id="2889"]')).toBeVisible()
    await browserExpect(page.locator('[data-stat="hp.shield"]')).toHaveAttribute('data-value', String(equipped.stats['hp.shield']))
    const importedReply = await libraryInvoke({}, 'list', undefined)
    if (!importedReply.ok) throw new Error(importedReply.code)
    expect(importedReply.library.fits).toHaveLength(2)
    expect(importedReply.library.fits.find(fit => fit.id === saved.id)).toEqual(saved)
    const imported = importedReply.library.fits.find(fit => fit.id !== saved.id)!
    expect(imported.request).toMatchObject({ skills: person.profile, modules: saved.request.modules, implants: [], boosters: [] })
    expect(imported.share).toEqual(decoded)
    expect(decodeFitResult(await transport.request('fit.evaluate', imported.request))).toEqual(equipped)
    await page.screenshot({ path: resolve(output, '07-share-import-readback.png') })
    expect(errors).toEqual([])
    await writeFile(resolve(output, 'actual-exchanges.json'), JSON.stringify({ lock, nativeElectron: false,
      productionBuild, persistenceDirectory: directory, person, equipped, actual, saved: savedReply.library, imported,
      share: { fullLoadoutRejected: true, explicitUnsavedVariant: true, codes, decoded }, exchanges }, null, 2))
    console.info('Actual combined fixed Host:', { skills: saved.request.skills, modules: saved.request.modules,
      implants: saved.request.implants, boosters: saved.request.boosters, shield: actual.stats['hp.shield'],
      speed: actual.stats['speed.max'], requiredSkills: gun.requiredSkills, share: decoded.format })
  } catch (error) {
    const failure = resolve(output, 'failure-' + Date.now())
    await mkdir(failure, { recursive: true })
    await page?.screenshot({ path: resolve(failure, 'actual-state.png') }).catch(() => {})
    await writeFile(resolve(failure, 'actual-exchanges.json'), JSON.stringify({ lock, nativeElectron: false, errors, exchanges }, null, 2))
    throw error
  } finally {
    try { await browser.close() } finally { transport.dispose() }
  }
}, 90000)
