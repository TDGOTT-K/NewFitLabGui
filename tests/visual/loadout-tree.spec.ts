import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { _electron, expect, test, type Page } from '@playwright/test'
import { PLAN_LAYOUT_KEY, type PlanLayout } from '../../src/lib/loadouts/layout'
import { LOADOUT_KEY, type LoadoutLibrary } from '../../src/lib/loadouts/model'
import { planSessionKey } from '../../src/lib/loadouts/session'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { t } from '../../src/lib/i18n/keyed/messages'
import { cleanupActiveOwnedElectron, runOwnedElectron } from '../helpers/owned-electron'
import { renamePlan } from '../helpers/plan-name'

test.afterEach(cleanupActiveOwnedElectron)

// Isolated, explicitly GUI-owned records, not old personal data or Host output.
const library: LoadoutLibrary = { version: 1, revision: 4, plans: [
  { id: 'alpha', name: 'Alpha', items: [] },
  { id: 'beta', name: 'Beta', items: [{ typeId: 19540, kind: 'implant', slot: 1 }] },
  { id: 'gamma', name: 'Gamma', items: [{ typeId: 9950, kind: 'booster', slot: 1 }] },
] }
const layout: PlanLayout = { version: 1, revision: 9, folders: ['Fleet/Sub', 'Empty Bay'], assignments: [
  { planId: 'beta', path: 'Fleet' }, { planId: 'gamma', path: 'Fleet/Sub' },
] }
const folder = (page: Page, path: string) => page.locator(`.loadout-dialog details[data-folder-path="${path}"]`)
const plan = (page: Page, id: string) => page.locator(`.loadout-dialog [data-plan-id="${id}"]`)

async function seed(page: Page, locale: Language, theme: string, rawLayout: string | null = JSON.stringify(layout)) {
  await page.addInitScript(({ locale, theme, libraryKey, layoutKey, rawLibrary, rawLayout }) => {
    localStorage.setItem('fitlab-language', locale); localStorage.setItem('fitlab.theme', theme)
    // One-time seeding preserves byte readback through reentry/reload/restart.
    if (localStorage.getItem(libraryKey) === null) {
      localStorage.setItem(libraryKey, rawLibrary)
      if (rawLayout !== null) localStorage.setItem(layoutKey, rawLayout)
    }
  }, { locale, theme, libraryKey: LOADOUT_KEY, layoutKey: PLAN_LAYOUT_KEY, rawLibrary: JSON.stringify(library), rawLayout })
}
async function open(page: Page) {
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    const state = window as unknown as { treeEvaluations: number; treeWrites: string[] }
    state.treeEvaluations = 0; state.treeWrites = []
    // Negative-only capability fixture: every metadata/calculation operation is
    // unavailable. No live Host success, slot admission or numerical evidence.
    const unavailable = async () => ({ status: 'unavailable' as const, reason: 'synthetic-unavailable' })
    workbench.catalogClient = { source: 'engine', search: async () => ({ source: 'engine', items: [], unavailable: 'synthetic-unavailable' }),
      type: unavailable, loadout: unavailable, requirements: unavailable, rack: unavailable, charges: unavailable }
    workbench.engineClient = { evaluateFit: async () => { state.treeEvaluations++; throw new Error('synthetic-unavailable') } }
  })
  await expect(page.locator('#library-page:visible, #editor-page:visible')).toHaveCount(1)
  if (await page.locator('#library-page').isVisible()) await page.locator('.library-row').first().click()
  await expect(page.locator('#editor-page')).toBeVisible()
  await page.locator('#implant-config').click()
  await page.locator('#plan-picker .loadout-manage').click()
  await expect(page.locator('.loadout-dialog .plan-list')).toBeVisible()
  await page.evaluate(() => {
    const set = Storage.prototype.setItem, state = window as unknown as { treeWrites: string[] }
    Storage.prototype.setItem = function(key: string, value: string) { state.treeWrites.push(key); return set.call(this, key, value) }
  })
}
async function unchanged(page: Page) {
  return page.evaluate(async ({ libraryKey, layoutKey }) => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    const state = window as unknown as { treeEvaluations: number; treeWrites: string[] }
    return JSON.parse(JSON.stringify({ input: workbench.input, past: workbench.past, future: workbench.future,
      evaluations: state.treeEvaluations, writes: state.treeWrites,
      library: localStorage.getItem(libraryKey), layout: localStorage.getItem(layoutKey) }))
  }, { libraryKey: LOADOUT_KEY, layoutKey: PLAN_LAYOUT_KEY })
}

for (const locale of Object.keys(languages) as Language[]) for (const theme of ['dark', 'light']) {
  test(`read-only plan folders and temporary path search ${locale}/${theme}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message))
    await seed(page, locale, theme); await page.goto('/#library'); await open(page)
    const dialog = page.locator('.loadout-dialog'), list = dialog.locator('.plan-list')
    const search = dialog.getByRole('textbox', { name: t(locale, 'characters.searchPlans'), exact: true })
    const before = await unchanged(page)
    await expect(list.locator('[aria-pressed="true"]')).toHaveAttribute('data-plan-id', 'alpha')
    await expect(list.locator(':scope > details')).toHaveCount(3)
    await expect(plan(page, 'alpha')).toBeVisible()
    await expect(folder(page, 'Fleet')).not.toHaveAttribute('open', '')
    await folder(page, 'Fleet').locator(':scope > summary').press('Enter')
    await expect(plan(page, 'beta')).toBeVisible()
    await expect(plan(page, 'gamma')).not.toBeVisible()
    // A collapsed nested group is forced open only for the query, including a
    // query matching solely the descendant's name or complete folder path.
    for (const query of ['Fleet', 'fleet/sub', 'Gamma']) {
      await search.fill(query)
      await expect(plan(page, 'gamma')).toBeVisible()
      await expect(folder(page, 'Fleet/Sub')).toHaveAttribute('open', '')
      await folder(page, 'Fleet/Sub').locator(':scope > summary').press('Enter')
      await expect(folder(page, 'Fleet/Sub')).toHaveAttribute('open', '')
      await expect(plan(page, 'beta')).toHaveCount(query === 'Fleet' ? 1 : 0)
      await expect(plan(page, 'alpha')).toHaveCount(0)
    }
    await search.fill('Empty Bay')
    await expect(list.locator(':scope > details')).toHaveCount(1)
    await expect(folder(page, 'Empty Bay').locator('.plan-tree-empty')).toHaveText(t(locale, 'loadouts.emptyFolder'))
    await expect(list).not.toContainText(t(locale, 'loadouts.noMatchingPlans'))
    await search.fill('No such plan')
    await expect(list).toHaveText(t(locale, 'loadouts.noMatchingPlans'))
    await search.fill('')
    await expect(list.locator('[aria-pressed="true"]')).toHaveAttribute('data-plan-id', 'alpha')
    await expect(folder(page, 'Fleet')).toHaveAttribute('open', '')
    await expect(folder(page, 'Fleet/Sub')).not.toHaveAttribute('open', '')
    await expect(plan(page, 'beta')).toBeVisible()
    await expect(plan(page, 'gamma')).not.toBeVisible()
    await plan(page, 'beta').click()
    await expect(plan(page, 'beta')).toHaveAttribute('aria-pressed', 'true')
    await expect(dialog.locator('[data-installed-type="19540"]')).toHaveCount(1)
    await expect(dialog.locator('.plan-name-row h2')).toHaveText('Beta')
    // Selection still clones, and the existing dirty Cancel leaves that clone
    // intact even when filtering hides it. No Save/Apply action is exercised.
    await renamePlan(dialog, locale, 'Unsaved Beta')
    const cacheKey = planSessionKey('fitting')
    const cached = () => page.evaluate(key => sessionStorage.getItem(key), cacheKey)
    const draftBytes = await cached()
    expect(JSON.parse(draftBytes!)).toMatchObject({ owner: 'fitting', plan: { id: 'beta', name: 'Unsaved Beta' } })
    await search.fill('Gamma'); await plan(page, 'gamma').click()
    await page.locator('.plan-confirm[open]').getByRole('button', { name: t(locale, 'workbenchTitle.cancel'), exact: true }).click()
    await expect(dialog.locator('.plan-name-row h2')).toHaveText('Unsaved Beta')
    await search.fill('')
    await expect(plan(page, 'beta')).toHaveAttribute('aria-pressed', 'true')
    expect(await cached()).toBe(draftBytes)
    expect(await unchanged(page)).toEqual({ ...before, writes: [...before.writes, cacheKey] })
    expect(errors).toEqual([])
    await page.screenshot({ path: info.outputPath(`plan-tree-${locale}-${theme}.png`) })
  })
}

for (const condition of ['absent', 'corrupt', 'future', 'unavailable'] as const) {
  test(`plan layout ${condition} preserves the basic library and original layout`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const raw = condition === 'absent' ? null : condition === 'corrupt' ? '{synthetic-unreadable'
      : JSON.stringify({ ...layout, ...(condition === 'future' ? { version: 2, futureField: 'retained' } : {}) })
    await seed(page, 'en', 'dark', raw)
    if (condition === 'unavailable') await page.addInitScript(key => {
      const get = Storage.prototype.getItem
      Storage.prototype.getItem = function(k: string) { if (k === key) throw new Error('synthetic unavailable'); return get.call(this, k) }
    }, PLAN_LAYOUT_KEY)
    await page.goto('/#library'); await open(page)
    const dialog = page.locator('.loadout-dialog')
    await expect(dialog.locator('.plan-list [data-plan-id]')).toHaveCount(3)
    if (condition === 'absent') await expect(dialog.locator('.plan-library [role="alert"]')).toHaveCount(0)
    else await expect(dialog.locator('.plan-library [role="alert"]')).toHaveText(t('en', condition === 'unavailable' ? 'loadouts.layoutUnavailable' : 'loadouts.layoutCorrupt'))
    await plan(page, 'beta').click()
    await expect(dialog.locator('[data-installed-type="19540"]')).toHaveCount(1)
    expect(await page.evaluate(libraryKey => ({ library: localStorage.getItem(libraryKey),
      writes: (window as unknown as { treeWrites: string[] }).treeWrites }), LOADOUT_KEY))
      .toEqual({ library: JSON.stringify(library), writes: [] })
    if (condition === 'unavailable') await expect(page.evaluate(key => localStorage.getItem(key), PLAN_LAYOUT_KEY)).rejects.toThrow('synthetic unavailable')
    else expect(await page.evaluate(key => localStorage.getItem(key), PLAN_LAYOUT_KEY)).toBe(raw)
  })
}

for (const condition of ['corrupt', 'unavailable'] as const) {
  test(`valid grouping cannot bypass a ${condition} saved-plan library`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    await seed(page, 'en', 'dark')
    await page.addInitScript(({ condition, key }) => {
      if (condition === 'corrupt') localStorage.setItem(key, '{synthetic-corrupt-library')
      else {
        const get = Storage.prototype.getItem
        Storage.prototype.getItem = function(k: string) { if (k === key) throw new Error('synthetic unavailable'); return get.call(this, k) }
      }
    }, { condition, key: LOADOUT_KEY })
    await page.goto('/#library'); await open(page)
    const dialog = page.locator('.loadout-dialog')
    await expect(dialog.locator('.plan-list [data-plan-id]')).toHaveCount(0)
    await expect(dialog.locator('.plan-library [role="alert"]')).toHaveText(t('en', condition === 'corrupt' ? 'loadouts.libraryCorrupt' : 'loadouts.libraryUnavailable'))
    await dialog.getByRole('button', { name: t('en', 'loadouts.new'), exact: true }).click()
    await expect(dialog.getByRole('button', { name: t('en', 'characters.save'), exact: true })).toBeDisabled()
    const cacheKey = planSessionKey('fitting')
    const draft = await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)!), cacheKey)
    expect(draft).toMatchObject({ owner: 'fitting', baseline: '', plan: { name: t('en', 'loadouts.new'), items: [] } })
    expect(await page.evaluate(key => ({ layout: localStorage.getItem(key), writes: (window as unknown as { treeWrites: string[] }).treeWrites }), PLAN_LAYOUT_KEY))
      .toEqual({ layout: JSON.stringify(layout), writes: [cacheKey] })
    if (condition === 'corrupt') expect(await page.evaluate(key => localStorage.getItem(key), LOADOUT_KEY)).toBe('{synthetic-corrupt-library')
  })
}

test('nested plan tree stays in its scroll pane and uses current theme tokens', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  const deepPath = Array.from({ length: 16 }, (_, i) => 'LongLogicalFolder' + i).join('/')
  await seed(page, 'en', 'dark', JSON.stringify({ ...layout, folders: [...layout.folders, deepPath] }))
  await page.goto('/#library'); await open(page)
  await folder(page, 'Empty Bay').locator(':scope > summary').click()
  const colorsUseTokens = await folder(page, 'Empty Bay').evaluate(node => {
    const children = node.querySelector('.plan-tree-children')!
    const empty = node.querySelector('.plan-tree-empty')!
    const sample = document.createElement('span')
    node.append(sample)
    sample.style.color = 'var(--line)'
    const line = getComputedStyle(sample).color
    sample.style.color = 'var(--muted)'
    const muted = getComputedStyle(sample).color
    return getComputedStyle(children).borderInlineStartColor === line && getComputedStyle(empty).color === muted
  })
  expect(colorsUseTokens).toBe(true)
  await page.locator('.loadout-dialog .plan-library input').fill('LongLogicalFolder15')
  await expect(folder(page, deepPath).locator('.plan-tree-empty')).toBeVisible()
  expect(await page.locator('.loadout-dialog .plan-list').evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
})

const organized: PlanLayout = { version: 1, revision: 12,
  folders: ['Operations/Sub', 'Empty Bay', 'Wing', 'Operations/Reserve'],
  assignments: [{ planId: 'beta', path: 'Operations' }, { planId: 'gamma', path: 'Operations/Sub' }],
}

test('plan folder commands acknowledge create and rename without changing either draft or the fit', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  const locale = 'zh-CN'
  await seed(page, locale, 'dark'); await page.goto('/#library'); await open(page)
  const dialog = page.locator('.loadout-dialog'), libraryPanel = dialog.locator('.plan-library')
  const menu = dialog.getByRole('menu', { name: t(locale, 'loadouts.folderActions') })
  const newFolder = t(locale, 'characters.newFolder')
  const input = dialog.getByRole('textbox', { name: t(locale, 'characters.folderName'), exact: true })
  const search = dialog.getByRole('textbox', { name: t(locale, 'characters.searchPlans'), exact: true })
  const name = dialog.locator('.plan-name-row h2')
  const fleet = folder(page, 'Fleet').locator(':scope > summary')
  await plan(page, 'alpha').click()
  await renamePlan(dialog, locale, 'Independent fitting draft')
  const drafts = (initialize = false) => page.evaluate(async seedOtherDraft => {
    const path = '/src/lib/loadouts/draft.svelte.ts'
    const { loadoutDrafts }: typeof import('../../src/lib/loadouts/draft.svelte') = await import(/* @vite-ignore */ path)
    if (seedOtherDraft) loadoutDrafts.characters.plan = { id: 'other', name: 'Independent Characters draft', items: [] }
    return JSON.parse(JSON.stringify(Object.values(loadoutDrafts).map(draft => ({
      plan: draft.plan, dirty: draft.dirty, baseRevision: draft.baseRevision, baseline: draft.baseline,
    }))))
  }, initialize)
  const draftsBefore = await drafts(true)
  const before = await unchanged(page)

  await libraryPanel.locator(':scope > b').click({ button: 'right' })
  await menu.getByRole('menuitem', { name: newFolder, exact: true }).click()
  await expect(input).toBeFocused()
  await expect(input).toHaveAttribute('maxlength', '40')
  await input.fill('Cancelled group'); await input.press('Escape')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: newFolder, exact: true })).toBeFocused()
  await dialog.getByRole('button', { name: newFolder, exact: true }).click()
  await input.fill('   '); await input.press('Enter')
  expect(await unchanged(page)).toEqual(before)
  await dialog.getByRole('button', { name: newFolder, exact: true }).click()
  await input.fill('Fleet'); await input.press('Enter')
  await expect(libraryPanel.getByRole('alert')).toHaveText(t(locale, 'loadouts.folderInvalid'))
  expect(await unchanged(page)).toEqual(before)

  await dialog.getByRole('button', { name: newFolder, exact: true }).click()
  await input.fill('Wing'); await input.press('Enter')
  await expect(folder(page, 'Wing').locator(':scope > summary')).toBeFocused()
  await fleet.press('Shift+F10')
  await expect(menu.getByRole('menuitem', { name: t(locale, 'loadouts.newChildFolder') })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(input).toBeFocused()
  await input.fill('Reserve'); await search.click()
  await expect(folder(page, 'Fleet/Reserve')).toBeVisible()
  await fleet.click({ button: 'right' })
  const rename = t(locale, 'characters.renameFolder')
  await menu.getByRole('menuitem', { name: rename }).click()
  const renameInput = dialog.getByRole('textbox', { name: rename, exact: true })
  await expect(renameInput).toBeFocused()
  expect(await renameInput.evaluate((node: HTMLInputElement) => [node.value, node.selectionStart, node.selectionEnd]))
    .toEqual(['Fleet', 0, 5])
  await renameInput.fill('Operations'); await renameInput.press('Enter')
  await expect(folder(page, 'Operations').locator(':scope > summary')).toBeFocused()
  await expect(folder(page, 'Operations/Reserve')).toBeVisible()
  await expect(folder(page, 'Fleet')).toHaveCount(0)
  await search.fill('Operations/Sub')
  await expect(plan(page, 'gamma')).toBeVisible()
  await expect(name).toHaveText('Independent fitting draft')
  expect(await drafts()).toEqual(draftsBefore)
  expect(await unchanged(page)).toEqual({ ...before, layout: JSON.stringify(organized),
    writes: [...before.writes, PLAN_LAYOUT_KEY, PLAN_LAYOUT_KEY, PLAN_LAYOUT_KEY],
  })
})

test('folder write rejection and closing the manager preserve the original tree on reentry', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await seed(page, 'en', 'light'); await page.goto('/#library'); await open(page)
  const dialog = page.locator('.loadout-dialog'), newFolder = dialog.getByRole('button', { name: t('en', 'characters.newFolder'), exact: true })
  const folderName = dialog.getByRole('textbox', { name: t('en', 'characters.folderName'), exact: true })
  const before = await unchanged(page)
  await page.evaluate(key => {
    const set = Storage.prototype.setItem
    Storage.prototype.setItem = function(k: string, value: string) {
      if (k === key) throw new DOMException('Synthetic quota', 'QuotaExceededError')
      set.call(this, k, value)
    }
  }, PLAN_LAYOUT_KEY)
  await newFolder.click()
  await folderName.fill('Rejected'); await folderName.press('Enter')
  await expect(dialog.getByRole('alert').filter({ hasText: t('en', 'loadouts.folderWriteFailed') })).toBeVisible()
  expect(await unchanged(page)).toEqual(before)
  await newFolder.click()
  await folderName.fill('Obsolete')
  await dialog.evaluate((node: HTMLDialogElement) => node.close())
  await expect(dialog).toBeHidden()
  await page.locator('#implant-config').click()
  await page.locator('#plan-picker .loadout-manage').click()
  await expect(newFolder).toBeVisible()
  await expect(folderName).toHaveCount(0)
  await expect(dialog.locator('.plan-library [role="alert"]')).toHaveCount(0)
  await expect(folder(page, 'Fleet')).toBeVisible()
  expect(await unchanged(page)).toEqual(before)
})

test('real Electron plan tree survives document reload and native restart without changing either record', async ({ baseURL }, info) => {
  test.skip(info.project.name !== 'new')
  const directory = mkdtempSync(join(tmpdir(), 'newfitlab-plan-tree-native-'))
  const env = Object.fromEntries(Object.entries(process.env).filter(([key, value]) =>
    value !== undefined && !['ELECTRON_RUN_AS_NODE', 'FITLAB_ENGINE_DLL', 'FITLAB_MARKET_CONSENT'].includes(key))) as Record<string, string>
  env.FITLAB_DEV_URL = baseURL!; env.FITLAB_GUI_DATA_ROOT = directory
  env.FITLAB_ENGINE_EXECUTABLE = '__unavailable_plan_tree_synthetic_engine__'
  for (const launch of [0, 1]) {
    await runOwnedElectron(() => _electron.launch({ args: ['.'], env }), async app => {
      const page = await app.firstWindow()
      await page.waitForURL(url => url.origin === new URL(baseURL!).origin)
      if (launch === 0) await seed(page, 'en', 'dark')
      await page.goto(new URL('/#library', baseURL).href); await page.reload(); await open(page)
      for (const reload of [false, true]) {
        if (reload) { await page.reload(); await open(page) }
        const search = page.locator('.loadout-dialog').getByRole('textbox', { name: t('en', 'characters.searchPlans'), exact: true })
        await search.fill('Fleet'); await expect(plan(page, 'gamma')).toBeVisible()
        await plan(page, 'gamma').click()
        await expect(plan(page, 'gamma')).toHaveAttribute('aria-pressed', 'true')
        await expect(page.locator('.loadout-dialog [data-installed-type="9950"]')).toHaveCount(1)
        await search.fill('Empty Bay'); await expect(folder(page, 'Empty Bay').locator('.plan-tree-empty')).toBeVisible()
        expect(await page.evaluate(({ a, b }) => [localStorage.getItem(a), localStorage.getItem(b)], { a: LOADOUT_KEY, b: PLAN_LAYOUT_KEY }))
          .toEqual([JSON.stringify(library), JSON.stringify(layout)])
      }
    })
  }
})

test('saved-plan folder changes from Characters survive Electron restart and fitting reentry', async ({ baseURL }, info) => {
  test.skip(info.project.name !== 'new')
  const directory = mkdtempSync(join(tmpdir(), 'newfitlab-plan-folders-native-'))
  const env = Object.fromEntries(Object.entries(process.env).filter(([key, value]) =>
    value !== undefined && !['ELECTRON_RUN_AS_NODE', 'FITLAB_ENGINE_DLL', 'FITLAB_MARKET_CONSENT'].includes(key))) as Record<string, string>
  env.FITLAB_DEV_URL = baseURL!; env.FITLAB_GUI_DATA_ROOT = directory
  env.FITLAB_ENGINE_EXECUTABLE = '__unavailable_plan_folders_synthetic_engine__'
  const records = (page: Page) => page.evaluate(({ plans, layout }) => [localStorage.getItem(plans), localStorage.getItem(layout)],
    { plans: LOADOUT_KEY, layout: PLAN_LAYOUT_KEY })
  const launch = () => _electron.launch({ args: ['.'], env })
  await runOwnedElectron(launch, async app => {
    const page = await app.firstWindow()
    await page.waitForURL(url => url.origin === new URL(baseURL!).origin)
    await seed(page, 'en', 'dark')
    await page.goto(new URL('/#library', baseURL).href); await page.reload(); await open(page)
    await page.keyboard.press('Escape')
    await page.locator('header a[href="#characters"]').click()
    await page.locator('#plans-tab').click()
    const panel = page.locator('#plans-panel')
    const name = panel.getByRole('textbox', { name: t('en', 'characters.folderName'), exact: true })
    const summary = panel.locator('summary[data-plan-folder="Fleet"]')
    const menu = panel.getByRole('menu', { name: t('en', 'loadouts.folderActions') })
    await panel.getByRole('button', { name: t('en', 'characters.newFolder'), exact: true }).click()
    await name.fill('Wing'); await name.press('Enter')
    await summary.press('Shift+F10')
    await menu.getByRole('menuitem', { name: t('en', 'loadouts.newChildFolder') }).click()
    await name.fill('Reserve'); await name.press('Enter')
    await summary.press('Shift+F10')
    const rename = t('en', 'characters.renameFolder')
    await menu.getByRole('menuitem', { name: rename }).click()
    const renameInput = panel.getByRole('textbox', { name: rename, exact: true })
    await renameInput.fill('Operations'); await renameInput.press('Enter')
    await expect(panel.locator('summary[data-plan-folder="Operations"]')).toBeFocused()
    expect(await records(page)).toEqual([JSON.stringify(library), JSON.stringify(organized)])
  })
  await runOwnedElectron(launch, async app => {
    const page = await app.firstWindow()
    await page.waitForURL(url => url.origin === new URL(baseURL!).origin)
    await page.goto(new URL('/#library', baseURL).href); await page.reload(); await open(page)
    const dialog = page.locator('.loadout-dialog')
    await dialog.getByRole('textbox', { name: t('en', 'characters.searchPlans'), exact: true }).fill('Operations')
    await expect(folder(page, 'Operations/Reserve')).toBeVisible()
    await expect(folder(page, 'Operations').locator('[data-plan-id="beta"]')).toBeVisible()
    await expect(folder(page, 'Operations/Sub').locator('[data-plan-id="gamma"]')).toBeVisible()
    await expect(folder(page, 'Fleet')).toHaveCount(0)
    expect(await records(page)).toEqual([JSON.stringify(library), JSON.stringify(organized)])
  })
})
