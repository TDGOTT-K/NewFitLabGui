import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { _electron, expect, test, type Page } from '@playwright/test'
import { PLAN_LAYOUT_KEY, type PlanLayout } from '../../src/lib/loadouts/layout'
import { LOADOUT_KEY, type LoadoutLibrary } from '../../src/lib/loadouts/model'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { t } from '../../src/lib/i18n/keyed/messages'
import { cleanupActiveOwnedElectron, runOwnedElectron } from '../helpers/owned-electron'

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
    workbench.catalogClient = { source: 'engine', search: async () => ({ source: 'engine', items: [], unavailable: true }),
      type: unavailable, loadout: unavailable, requirements: unavailable, rack: unavailable, charges: unavailable }
    workbench.engineClient = { evaluateFit: async () => { state.treeEvaluations++; throw new Error('synthetic-unavailable') } }
  })
  await expect(page.locator('#library-page:visible, #editor-page:visible')).toHaveCount(1)
  if (await page.locator('#library-page').isVisible()) await page.locator('.library-row').first().click()
  await expect(page.locator('#editor-page')).toBeVisible()
  await page.locator('#implant-config').click()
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
    // No #239 auto-selection bundled into this independent main-based branch.
    await expect(list.locator('[aria-pressed="true"]')).toHaveCount(0)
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
    await expect(folder(page, 'Fleet')).toHaveAttribute('open', '')
    await expect(folder(page, 'Fleet/Sub')).not.toHaveAttribute('open', '')
    await expect(plan(page, 'beta')).toBeVisible()
    await expect(plan(page, 'gamma')).not.toBeVisible()
    await plan(page, 'beta').click()
    await expect(plan(page, 'beta')).toHaveAttribute('aria-pressed', 'true')
    await expect(dialog.locator('[data-installed-type="19540"]')).toHaveCount(1)
    await expect(dialog.getByRole('textbox', { name: t(locale, 'loadouts.name'), exact: true })).toHaveValue('Beta')
    // Selection still clones, and the existing dirty Cancel leaves that clone
    // intact even when filtering hides it. No Save/Apply action is exercised.
    await dialog.getByRole('textbox', { name: t(locale, 'loadouts.name'), exact: true }).fill('Unsaved Beta')
    await search.fill('Gamma'); await plan(page, 'gamma').click()
    await page.locator('.plan-confirm[open]').getByRole('button', { name: t(locale, 'workbenchTitle.cancel'), exact: true }).click()
    await expect(dialog.getByRole('textbox', { name: t(locale, 'loadouts.name'), exact: true })).toHaveValue('Unsaved Beta')
    await search.fill('')
    await expect(plan(page, 'beta')).toHaveAttribute('aria-pressed', 'true')
    expect(await unchanged(page)).toEqual(before)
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
    expect(await page.evaluate(key => ({ layout: localStorage.getItem(key), writes: (window as unknown as { treeWrites: string[] }).treeWrites }), PLAN_LAYOUT_KEY))
      .toEqual({ layout: JSON.stringify(layout), writes: [] })
    if (condition === 'corrupt') expect(await page.evaluate(key => localStorage.getItem(key), LOADOUT_KEY)).toBe('{synthetic-corrupt-library')
  })
}

test('plan tree styles use the public old-source geometry and current theme tokens', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await seed(page, 'en', 'dark'); await page.goto('/#library'); await open(page)
  await folder(page, 'Empty Bay').locator(':scope > summary').click()
  const geometry = await folder(page, 'Empty Bay').evaluate(node => {
    const header = getComputedStyle(node.querySelector('summary')!), children = getComputedStyle(node.querySelector('.plan-tree-children')!)
    const empty = getComputedStyle(node.querySelector('.plan-tree-empty')!), theme = getComputedStyle(document.documentElement)
    return { header: [header.fontSize, header.padding, header.gap], children: [children.margin, children.paddingLeft, children.borderLeftColor],
      empty: [empty.fontSize, empty.padding, empty.color], line: theme.getPropertyValue('--line').trim(), muted: theme.getPropertyValue('--muted').trim() }
  })
  expect(geometry.header).toEqual(['11px', '5px 8px', '8px'])
  expect(geometry.children.slice(0, 2)).toEqual(['0px 8px 4px 15px', '10px'])
  expect(geometry.empty.slice(0, 2)).toEqual(['10px', '5px 9px'])
  // Browser-resolved token colors, not hard-coded palette values.
  const tokenColors = await page.evaluate(() => {
    const node = document.createElement('span'); document.body.append(node)
    node.style.color = 'var(--line)'; const line = getComputedStyle(node).color
    node.style.color = 'var(--muted)'; const muted = getComputedStyle(node).color
    node.remove(); return { line, muted }
  })
  expect(geometry.children[2]).toBe(tokenColors.line); expect(geometry.empty[2]).toBe(tokenColors.muted)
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
