import { expect as browserExpect, type Page } from '@playwright/test'
import { fixtureElectron as _electron } from '../../../tests/helpers/fixture-electron'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { expect, it } from 'vitest'
import fixture from '../../../reference/fixture.json'
import { t } from '../i18n/keyed/messages'
import { createPersonalFit, pickCreationHull } from '../../../tests/helpers/create-personal-fit'
import { languages, type Language } from '../i18n/languages'
import codes from '../share/fixtures.json'
import { decodeFitCodes } from '../share/codec'
import type { PersonalFit, PersonalLibrary, LibraryReply } from '../library/personal.svelte'
import { decodeCatalogPage, decodeTypeInfo } from './host-contract'
import { decodeFitResult } from './host-contract'
import type { HostFitResult, Rack } from './types'

const require = createRequire(import.meta.url)
const { HostTransport, hostOptions } = require('../../../desktop/host-transport.cjs')
const { PersonalFitLibrary } = require('../../../desktop/personal-fits.cjs') as {
  PersonalFitLibrary: new (userData: string) => {
    save(fit: PersonalFit): Promise<PersonalLibrary>
    list(): Promise<PersonalLibrary>
  }
}
const keys = ['cpu.used', 'pg.used', 'hp.shield'] as const
async function assertStats(page: Page, result: HostFitResult) {
  const number = (value: number) => new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(value)
  for (const key of keys) {
    expect(result.stats[key]).toBeDefined()
    await browserExpect(page.locator(`[data-stat="${key}"]`)).toHaveAttribute('data-value', String(result.stats[key]))
    if (key === 'hp.shield') await browserExpect(page.locator(`[data-stat="${key}"]`)).toHaveText(t('zh-CN', 'fit.value', { value: number(result.stats[key]!), unit: 'HP' }))
    else {
      const resource = key.split('.')[0]!, total = result.stats[resource + '.total']!
      expect(total).toBeDefined()
      await browserExpect(page.locator(`[data-stat="${key}"]`)).toHaveText(t('zh-CN', 'fit.meter', {
        used: number(result.stats[key]!), total: number(total), unit: resource === 'cpu' ? 'tf' : 'MW',
      }))
    }
  }
  for (const issue of result.issues.filter(issue => issue.path && /^(high|med|low|rig|sub|drone):/.test(issue.path))) {
    await browserExpect(page.locator(`[data-issue-path="${issue.path}"]`).filter({ hasText: issue.code }).filter({ hasText: issue.message })).toHaveCount(1)
  }
  await browserExpect(page.locator('[data-stat="cap.stability"]')).toHaveText(t('zh-CN', 'fit.unavailable'))
}
async function library(page: Page) {
  const reply: LibraryReply = await page.evaluate(() => window.fitlabPersonalFits!.list())
  if (!reply.ok) throw new Error(reply.code)
  return reply.library
}

it('real desktop acceptance: pick Rifter, fit each native rack, charge/drone/cargo, compare CLI, save, restart main and reload identical inputs/results', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'newfitlab-fitting-flow-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_DEV_URL; delete env.FITLAB_MARKET_CONSENT
  env.FITLAB_GUI_DATA_ROOT = directory
  const transport = new HostTransport(hostOptions())
  let app: Awaited<ReturnType<typeof _electron.launch>> | undefined
  try {
    const hullId = fixture.fits[0]!.shipId
    const hull = decodeTypeInfo(await transport.request('catalog.type', { typeId: hullId }))
    expect(hull.slots).toBeDefined() // Old/incompatible artifacts FAIL, not skip or fall back.
    const specifications = [
      { rack: 'high', name: '200mm AutoCannon II' }, { rack: 'med', name: '1MN Afterburner I' },
      { rack: 'low', name: 'Damage Control II' }, { rack: 'rig', name: 'Small Projectile Burst Aerator I' },
    ] as const
    const modules: { rack: Rack; typeId: number; name: string }[] = []
    for (const specification of specifications) {
      const page = decodeCatalogPage(await transport.request('catalog.search', { query: specification.name, prefix: false }))
      const item = page.types.find(type => type.name === specification.name)
      expect(item, specification.name).toBeDefined()
      const details = decodeTypeInfo(await transport.request('catalog.type', { typeId: item!.typeId }))
      expect(details.rack).toBe(specification.rack)
      expect(details.metadataStates).toContain('online')
      expect(details.acceptedStates).toEqual(expect.arrayContaining(details.metadataStates!))
      modules.push({ ...specification, typeId: item!.typeId })
    }
    app = await _electron.launch({ args: ['.'], env })
    let page = await app.firstWindow()
    await page.waitForURL('**/dist/desktop.html')
    await page.route('https://images.evetech.net/**', route => route.abort())
    await createPersonalFit(page, hullId)
    await browserExpect(page.locator('#slots')).toHaveAttribute('data-source', 'engine')
    for (const module of modules) {
      await page.locator(`.slot[data-rack="${module.rack}"][data-index="0"] .module`).click()
      await page.locator('#search').fill(module.name)
      await page.locator(`#tree [data-id="${module.typeId}"]`).waitFor()
      await page.locator(`#tree [data-id="${module.typeId}"]`).dblclick()
      await browserExpect(page.locator(`.slot[data-rack="${module.rack}"][data-index="0"] .module`)).not.toContainText('空槽')
      await browserExpect(page.locator(`.slot[data-rack="${module.rack}"][data-index="0"] .name small`)).toHaveText('在线')
    }
    await page.locator('.slot[data-rack="high"][data-index="0"] .module').click({ button: 'right' })
    await page.getByRole('menuitem', { name: '激活', exact: true }).click()
    await page.locator('.slot[data-rack="high"][data-index="0"] .ammo').click()
    await page.locator('#search').fill('Hail S')
    await page.locator('#tree [data-id="12608"]').dblclick()
    await browserExpect(page.locator('.slot[data-rack="high"][data-index="0"] .ammo')).toContainText('冰雹')
    await page.locator('[data-bay="drone"] .bay-filter').click()
    await page.locator('#search').fill('Hobgoblin I')
    await page.locator('#tree [data-id="2454"]').dblclick()
    await page.locator('[data-bay="drone"] [data-type-id="2454"]').waitFor()
    await page.locator('[data-bay="cargo"] .bay-filter').click()
    await page.locator('#search').fill('Tritanium')
    await page.locator('#tree [data-id="34"]').dblclick()
    await page.locator('[data-bay="cargo"] [data-type-id="34"]').waitFor()
    await page.locator('#rename-fit').click()
    await page.locator('.fit-name-input').fill('Issue 43 fixture {name} $&')
    await page.locator('.fit-name-input').press('Enter')
    await page.locator('#save-fit').click()
    await browserExpect(page.locator('#save')).toHaveText(t('zh-CN', 'personal.saved'))
    let saved = await library(page)
    expect(saved.fits).toHaveLength(1)
    let fit: PersonalFit = saved.fits[0]!
    expect(fit.request.hullTypeId).toBe(hullId)
    expect(fit.request.modules).toEqual(modules.map(module => ({ rack: module.rack, index: 0, typeId: module.typeId,
      state: module.rack === 'high' ? 'active' : 'online', ...(module.rack === 'high' ? { chargeTypeId: 12608 } : {}) })))
    expect(fit.request.drones).toEqual([{ typeId: 2454, index: 0, count: 1, active: 0 }])
    expect(fit.request.cargo).toEqual([{ typeId: 34, quantity: 1 }])
    const evaluated = decodeFitResult(await transport.request('fit.evaluate', fit.request))
    await assertStats(page, evaluated)
    // Library notes is an explicit full-row save through the real sandboxed
    // preload/persistence path, not the title's draft-only Notes action.
    await page.locator('#fit-library').click()
    const row = page.locator(`.library-row[data-fit-id="${fit.id}"]`)
    await row.focus(); await row.press('Shift+F10')
    await page.getByRole('menuitem', { name: t('zh-CN', 'library.editNotes'), exact: true }).click()
    const notesDialog = page.locator('.library-notes-dialog'), notesInput = notesDialog.getByRole('textbox')
    await browserExpect(notesInput).toBeFocused(); await browserExpect(notesInput).toHaveAttribute('maxlength', '4000')
    await notesInput.fill('Cancelled notes'); await notesInput.press('Escape')
    expect(await library(page)).toEqual(saved)
    await row.press('ContextMenu')
    await page.getByRole('menuitem', { name: t('zh-CN', 'library.editNotes'), exact: true }).click()
    await notesInput.fill('  Native library notes\n<b>{notes} $&</b>  ')
    await notesDialog.getByRole('button', { name: t('zh-CN', 'library.saveNotes'), exact: true }).click()
    await browserExpect(notesDialog).not.toBeVisible()
    const noted = await library(page)
    expect(noted).toEqual({ ...saved, fits: [{ ...fit, notes: 'Native library notes\n<b>{notes} $&</b>' }] })
    saved = noted; fit = saved.fits[0]!
    const disk = JSON.parse(await readFile(join(directory, 'newfitlab-gui', 'personal-fits.v1.json'), 'utf8'))
    expect(disk).toEqual(saved)
    await app.close(); app = undefined
    app = await _electron.launch({ args: ['.'], env })
    page = await app.firstWindow()
    await page.route('https://images.evetech.net/**', route => route.abort())
    await browserExpect(page.locator('#editor-page h1')).toHaveText(fit.name)
    expect(await library(page)).toEqual(saved)
    await assertStats(page, evaluated)
    const reloadedResult = await page.evaluate(async request => window.fitlabEngine!.evaluateFit(request), fit.request)
    expect(reloadedResult).toEqual({ ok: true, result: evaluated })
    await page.locator('#fit-library').click()
    await browserExpect(page.locator(`.library-row[data-fit-id="${fit.id}"]`)).toContainText(fit.name)
    await browserExpect(page.locator(`.library-row[data-fit-id="${fixture.fits[0]!.id}"]`)).toBeVisible()
  } finally {
    transport.dispose()
    await app?.close()
    await rm(directory, { recursive: true, force: true })
  }
}, 90000)

// Review screenshots are evidence for new live/personal surfaces, never replacement baselines.
async function noOverflow(page: Page, selector: string) {
  const failures = await page.locator(selector).evaluate(root => {
    const bounds = root.getBoundingClientRect()
    if (bounds.left < 0 || bounds.right > innerWidth) return ['outside viewport']
    return [root, ...root.querySelectorAll<HTMLElement>('button, input, select, textarea, label, p, h2, h3, output, .stat-line span, .resource span, .ship-caption, .ship-caption small')]
      .filter(element => element.getBoundingClientRect().width > 0)
      .filter(element => element.scrollWidth > element.clientWidth || element.getBoundingClientRect().left < bounds.left || element.getBoundingClientRect().right > bounds.right)
      .map(element => element.getAttribute('aria-label') || element.id || element.className || element.tagName)
  })
  expect(failures, `strict labelled-control overflow: ${selector}`).toEqual([])
}
for (const locale of Object.keys(languages) as Language[]) for (const theme of ['dark', 'light'] as const) {
  it(`personal live flow ${locale}/${theme}: labelled controls, stats, duplicate, rename, confirmed delete and lossless EVF4 import`, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'newfitlab-personal-locale-'))
    const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
    delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_DEV_URL; delete env.FITLAB_MARKET_CONSENT
    env.FITLAB_GUI_DATA_ROOT = directory
    const app = await _electron.launch({ args: ['.'], env })
    try {
      const page = await app.firstWindow()
      await page.waitForURL('**/dist/desktop.html')
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.route('https://images.evetech.net/**', route => route.abort())
      await page.locator('.utility-navigation a').filter({ hasText: '设置' }).click()
      await page.locator('#settings-language').selectOption(locale)
      await page.locator('#settings-theme').selectOption(theme)
      await page.keyboard.press('Escape')
      await browserExpect(page.locator('#new-personal-fit')).toHaveText(t(locale, 'personal.new'))
      await page.locator('#new-personal-fit').click()
      const picker = page.getByRole('dialog', { name: t(locale, 'personal.pick') })
      await pickCreationHull(page)
      await noOverflow(page, 'dialog[open]')
      const output = 'test-results/personal-fitting-localization'
      await mkdir(output, { recursive: true })
      await page.screenshot({ path: join(output, `${locale}-${theme}-picker.png`) })
      await picker.locator('#new-fit-hull-next').click()
      await page.locator('#create-fit-form button[type="submit"]').click()
      await page.locator('#engine-status').filter({ hasText: t(locale, 'fit.available') }).waitFor()
      await browserExpect(page.locator('[data-stat="cpu.used"]')).toHaveAttribute('data-value', '0')
      await page.locator('#save-fit').click()
      await browserExpect(page.locator('#save')).toHaveText(t(locale, 'personal.saved'))
      await browserExpect(page.locator('#duplicate-fit')).toHaveText(t(locale, 'personal.duplicate'))
      await noOverflow(page, '.fit-actions')
      await noOverflow(page, '.inspector')
      await page.screenshot({ path: join(output, `${locale}-${theme}-stats.png`) })
      await page.locator('#duplicate-fit').click()
      await browserExpect(page.locator('#save')).toHaveText(t(locale, 'personal.saved'))
      expect((await library(page)).fits).toHaveLength(2)
      await page.locator('#rename-fit').click()
      const name = `Personal {name} $& ${locale}`
      await page.locator('.fit-name-input').fill(name)
      await page.locator('.fit-name-input').press('Enter')
      await page.locator('#save-fit').click()
      await browserExpect(page.locator('#save')).toHaveText(t(locale, 'personal.saved'))
      expect((await library(page)).fits.at(-1)?.name).toBe(name)
      await page.locator('#delete-personal-fit').click()
      const confirmation = page.getByRole('dialog', { name: t(locale, 'personal.delete') })
      await browserExpect(confirmation.locator('p')).toHaveText(t(locale, 'personal.confirm', { name }))
      await noOverflow(page, 'dialog[open]')
      await page.screenshot({ path: join(output, `${locale}-${theme}-delete.png`) })
      await confirmation.getByRole('button', { name: t(locale, 'personal.cancel'), exact: true }).click()
      expect((await library(page)).fits).toHaveLength(2)
      await page.locator('#delete-personal-fit').click()
      await confirmation.getByRole('button', { name: t(locale, 'personal.delete'), exact: true }).click()
      await browserExpect(page.locator('#new-personal-fit')).toBeVisible()
      expect((await library(page)).fits).toHaveLength(1)
      const { openCodeImport } = await import('../../../tests/helpers/share-import')
      await openCodeImport(page)
      const share = page.locator('.share-dialog[open]')
      await share.locator('textarea').fill(codes.extended4.join('\n'))
      await share.getByRole('button', { name: t(locale, 'share.parse'), exact: true }).click()
      await browserExpect(share.getByRole('button', { name: t(locale, 'personal.import'), exact: true })).toBeEnabled()
      await noOverflow(page, '.share-dialog[open]')
      await page.screenshot({ path: join(output, `${locale}-${theme}-import.png`) })
      await share.getByRole('button', { name: t(locale, 'personal.import'), exact: true }).click()
      await browserExpect(share).not.toBeVisible()
      const stored = await library(page)
      expect(stored.fits).toHaveLength(2)
      expect(stored.fits.at(-1)?.share).toEqual(await decodeFitCodes(codes.extended4))
      await browserExpect(page.locator('.inspector .notice').first()).not.toContainText(t(locale, 'fit.available'))
      await page.locator('#fit-library').click()
      await browserExpect(page.locator(`.library-row[data-fit-id="${stored.fits.at(-1)!.id}"]`)).toContainText(t(locale, 'personal.label'))
    } finally { await app.close(); await rm(directory, { recursive: true, force: true }) }
  })
}

for (const [raw, code] of [['{bad json', 'LIBRARY_CORRUPT'], ['{"version":999,"fits":[]}', 'LIBRARY_VERSION']] as const) {
  it(`real desktop surfaces ${code} without replacing or dropping the file`, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'newfitlab-corrupt-library-'))
    await mkdir(join(directory, 'newfitlab-gui'))
    const file = join(directory, 'newfitlab-gui', 'personal-fits.v1.json')
    await writeFile(file, raw)
    const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
    delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_DEV_URL; delete env.FITLAB_MARKET_CONSENT
    env.FITLAB_GUI_DATA_ROOT = directory
    const app = await _electron.launch({ args: ['.'], env })
    try {
      const page = await app.firstWindow()
      await page.waitForURL('**/dist/desktop.html')
      await browserExpect(page.locator('#library-page [role="alert"]')).toHaveText(t('zh-CN', 'personal.failure', { code }))
      expect(await page.evaluate(() => window.fitlabPersonalFits!.list())).toEqual({ ok: false, code })
      expect(await readFile(file, 'utf8')).toBe(raw)
    } finally { await app.close(); await rm(directory, { recursive: true, force: true }) }
  })
}

it('restarts on the last opened saved fit, not merely the last written fit, without changing either request', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'newfitlab-selected-fit-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_DEV_URL; delete env.FITLAB_MARKET_CONSENT
  env.FITLAB_GUI_DATA_ROOT = directory
  const first: PersonalFit = { id: 'personal-12345678-1234-1234-1234-123456789abc', name: 'Earlier saved, last opened', tags: [], notes: '', characterName: '',
    request: { schemaVersion: 'fit-eval-v1', hullTypeId: fixture.fits[0]!.shipId, modules: [{ rack: 'high', index: 0, typeId: 2889, state: 'online' }],
      drones: [], implants: [], boosters: [], skills: { defaultLevel: 0, levels: {} }, cargo: [] } }
  const second: PersonalFit = { ...structuredClone(first), id: 'personal-22345678-1234-1234-1234-123456789abc', name: 'Most recently written', request: { ...first.request, modules: [] } }
  const transport = new HostTransport(hostOptions())
  let app: Awaited<ReturnType<typeof _electron.launch>> | undefined
  try {
    // Seed on disk before the renderer can read or restore a partial library.
    const userData = join(directory, 'newfitlab-gui')
    const seed = new PersonalFitLibrary(userData)
    await seed.save(first)
    await seed.save(second)
    expect(await new PersonalFitLibrary(userData).list()).toEqual({ version: 1, fits: [first, second], selectedId: second.id })
    app = await _electron.launch({ args: ['.'], env })
    let page = await app.firstWindow()
    await page.route('https://images.evetech.net/**', route => route.abort())
    await browserExpect(page.locator('#editor-page h1')).toHaveText(second.name)
    await page.locator('#fit-library').click()
    await page.locator(`.library-row[data-fit-id="${first.id}"]`).click()
    await browserExpect(page.locator('#editor-page h1')).toHaveText(first.name)
    await browserExpect.poll(async () => (await library(page)).selectedId).toBe(first.id)
    const result = decodeFitResult(await transport.request('fit.evaluate', first.request))
    await assertStats(page, result)
    await app.close(); app = undefined
    app = await _electron.launch({ args: ['.'], env })
    page = await app.firstWindow()
    await page.route('https://images.evetech.net/**', route => route.abort())
    await browserExpect(page.locator('#editor-page h1')).toHaveText(first.name)
    expect(await library(page)).toEqual({ version: 1, fits: [first, second], selectedId: first.id })
    await assertStats(page, result)
  } finally { transport.dispose(); await app?.close(); await rm(directory, { recursive: true, force: true }) }
})

it('reopens explicit rejected module states and out-of-layout positions without clamping or hiding their Host diagnostics', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'newfitlab-rejected-input-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_DEV_URL; delete env.FITLAB_MARKET_CONSENT
  env.FITLAB_GUI_DATA_ROOT = directory
  const fit: PersonalFit = { id: 'personal-12345678-1234-1234-1234-123456789abc', name: 'Rejected fixture inputs', tags: [], notes: '', characterName: '',
    request: { schemaVersion: 'fit-eval-v1', hullTypeId: 587, modules: [
      { rack: 'low', index: 0, typeId: 2048, state: 'active' }, { rack: 'high', index: 99, typeId: 2889, state: 'online' },
    ], drones: [], implants: [], boosters: [], skills: { defaultLevel: 5, levels: {} }, cargo: null } }
  const transport = new HostTransport(hostOptions())
  let app: Awaited<ReturnType<typeof _electron.launch>> | undefined
  try {
    const result = decodeFitResult(await transport.request('fit.evaluate', fit.request))
    expect(result.issues).toContainEqual(expect.objectContaining({ code: 'MODULE_STATE_UNSUPPORTED', severity: 'error', path: 'low:0' }))
    expect(result.issues).toContainEqual(expect.objectContaining({ severity: 'error', path: 'high:99' }))
    app = await _electron.launch({ args: ['.'], env })
    let page = await app.firstWindow()
      await page.waitForURL('**/dist/desktop.html')
    expect(await page.evaluate(fit => window.fitlabPersonalFits!.save(fit), fit)).toMatchObject({ ok: true })
    await app.close(); app = undefined
    app = await _electron.launch({ args: ['.'], env })
    page = await app.firstWindow()
    await page.route('https://images.evetech.net/**', route => route.abort())
    await browserExpect(page.locator('#editor-page h1')).toHaveText(fit.name)
    expect((await library(page)).fits[0]).toEqual(fit)
    await assertStats(page, result)
    await browserExpect(page.locator('.slot[data-rack="low"][data-index="0"] .name small')).toHaveText('激活')
    await browserExpect(page.locator('.fitted-identities [data-fitted-type-id="2889"]')).toBeVisible()
  } finally { transport.dispose(); await app?.close(); await rm(directory, { recursive: true, force: true }) }
})
