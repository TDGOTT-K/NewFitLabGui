import { readFileSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { _electron, expect, test, type Page } from '@playwright/test'
import { t } from '../../src/lib/i18n/keyed/messages'
import { cleanupActiveOwnedElectron, runOwnedElectron } from '../helpers/owned-electron'
import type { CatalogQuery } from '../../src/lib/catalog/types'
import type { LoadoutDraft } from '../../src/lib/loadouts/draft.svelte'
import { languages, type Language } from '../../src/lib/i18n/languages'

test.afterEach(cleanupActiveOwnedElectron)
type Owner = 'characters' | 'fitting'
type FixtureState = {
  setMode: 'complete' | 'incomplete' | 'duplicate' | 'unavailable' | 'fixture'
  activation: 'ready' | 'rejected' | 'changed' | 'delayed'
  releaseSet: () => void
  evaluations: number
}
// Fictional explicit ID/slot/name fixture, not canonical membership, actual
// engine admission, official live catalog completeness or successful analysis.
async function prepare(page: Page, owner: Owner, theme = 'dark', mode: FixtureState['setMode'] = 'complete', url = '/#library', locale: Language = 'en') {
  await page.addInitScript(({ theme, locale }) => {
    localStorage.setItem('fitlab-language', locale); localStorage.setItem('fitlab.theme', theme)
    localStorage.setItem('newfitlab.gui.loadouts.v1', JSON.stringify({ version: 1, revision: 4, plans: [{
      id: 'fictional-plan', name: 'Original saved input', items: [
        { typeId: 910002, kind: 'implant', slot: 2 }, { typeId: 910008, kind: 'implant', slot: 8 },
        { typeId: 920002, kind: 'booster', slot: 2 },
      ],
    }] }))
  }, { theme, locale })
  await page.goto(url)
  // Native firstWindow may already be at this hash. This isolated synthetic
  // fixture uses a document recreation so its init script actually runs.
  await page.reload()
  await page.locator('.library-row').first().click()
  await page.evaluate(async ({ mode, owner }) => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const state = window as unknown as FixtureState
    state.setMode = mode; state.activation = 'ready'; state.evaluations = 0
    const draftsPath = '/src/lib/loadouts/draft.svelte.ts'
    const { loadoutDrafts } = await import(/* @vite-ignore */ draftsPath)
    const other = loadoutDrafts[owner === 'characters' ? 'fitting' : 'characters']
    other.plan = JSON.parse(localStorage.getItem('newfitlab.gui.loadouts.v1')!).plans[0]
    other.baseline = JSON.stringify(other.plan); other.baseRevision = 4
    const pending: (() => void)[] = []
    state.releaseSet = () => pending.splice(0).forEach(resolve => resolve())
    const rows = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Omega'].map((suffix, index) => ({
      typeId: 900001 + index, name: `High-grade P2cSynthetic ${suffix}`, englishName: `High-grade P2cSynthetic ${suffix}`,
      names: { en: `High-grade P2cSynthetic ${suffix}` }, groupId: 1, path: ['Category 20'],
    }))
    workbench.catalogClient = {
      source: 'engine',
      search: async ({ query, offset = 0 }: CatalogQuery) => {
        const all = state.setMode === 'incomplete' ? rows.slice(0, 5) : rows
        const matched = all.filter(row => row.englishName.toLowerCase().includes(query.trim().toLowerCase()))
        const items = query ? matched : matched.slice(offset, offset + 3)
        const next = offset + items.length
        return { source: state.setMode === 'fixture' ? 'display-fixture' : 'engine', total: matched.length, items,
          ...(state.setMode === 'unavailable' ? { unavailable: 'private diagnostics' } : {}),
          ...(next < matched.length ? { nextOffset: next } : {}) }
      },
      type: async (id: number) => ({ status: 'available', value: rows.find(row => row.typeId === id) ?? {
        typeId: id, name: 'Fictional occupied', englishName: 'Fictional occupied', groupId: 1, path: ['Category 20'],
      } }),
      loadout: async (id: number) => {
        if (state.activation === 'delayed') await new Promise<void>(resolve => pending.push(resolve))
        if (state.activation === 'rejected') throw new Error('private diagnostics')
        return { status: 'available', value: { kind: 'implant', slot: state.setMode === 'duplicate' || state.activation === 'changed' ? 1 : id - 900000 } }
      },
      charges: async () => ({ status: 'unavailable', reason: 'fixture' }),
      requirements: async () => ({ status: 'unavailable', reason: 'fixture' }),
      rack: async () => ({ status: 'unavailable', reason: 'fixture' }),
    }
    workbench.engineClient = { evaluateFit: async () => { state.evaluations++; throw new Error('Synthetic analysis always unavailable') } }
  }, { mode, owner })
  if (owner === 'characters') {
    await page.locator('header a[href="#characters"]').click(); await page.locator('#plans-tab').click()
  } else await page.locator('#implant-config').click()
  const panel = page.locator(owner === 'characters' ? '#plans-panel' : '.loadout-dialog')
  await panel.locator('.plan-list button').click()
  await panel.getByRole('textbox', { name: t(locale, 'loadouts.searchItems'), exact: true }).fill('P2cSynthetic')
  return panel
}
const snapshot = (page: Page) => page.evaluate(async () => {
  const path = '/src/lib/workbench/store.svelte.ts', draftsPath = '/src/lib/loadouts/draft.svelte.ts'
  const { workbench } = await import(/* @vite-ignore */ path), { loadoutDrafts } = await import(/* @vite-ignore */ draftsPath)
  return JSON.parse(JSON.stringify({ fitting: workbench.snapshot(), past: workbench.past, future: workbench.future,
    drafts: Object.fromEntries(Object.entries(loadoutDrafts as Record<Owner, LoadoutDraft>).map(([key, value]) => [key, {
      plan: value.plan, baseline: value.baseline, revision: value.baseRevision, dirty: value.dirty, busy: value.busy,
    }])), library: localStorage.getItem('newfitlab.gui.loadouts.v1'), evaluations: (window as unknown as FixtureState).evaluations }))
})

for (const owner of ['characters', 'fitting'] as const) for (const theme of ['dark', 'light']) for (const fill of [false, true]) {
  test(`quiet fictional set ${owner}/${theme}/${fill ? 'fill' : 'full'}: input-only, previews and no-op`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const panel = await prepare(page, owner, theme), before = await snapshot(page)
    const summary = panel.locator('[data-implant-set]')
    await expect(summary).toContainText('0/6')
    await expect(panel.locator('.implant-set [data-type-id]')).toHaveCount(6)
    await summary.click({ button: 'right' })
    const menu = panel.locator('.implant-set-menu')
    const full = menu.getByRole('menuitem', { name: t('en', 'loadouts.setFull'), exact: false })
    const empty = menu.getByRole('menuitem', { name: t('en', 'loadouts.setFill'), exact: false })
    await expect(full).toContainText(t('en', 'loadouts.setCounts', { replace: '1', install: '5' }))
    await expect(empty).toContainText(t('en', 'loadouts.setCounts', { replace: '0', install: '5' }))
    await expect(full).toHaveAttribute('title', /Slot 2: replace Fictional occupied → High-grade P2cSynthetic Beta/)
    expect(await empty.getAttribute('title')).not.toMatch(/Slot 2:/)
    await (fill ? empty : full).click()
    await expect(summary).toContainText(fill ? '5/6' : '6/6')
    const after = await snapshot(page), other = owner === 'characters' ? 'fitting' : 'characters'
    expect(after.library).toBe(before.library); expect(after.fitting).toEqual(before.fitting)
    expect(after.past).toEqual(before.past); expect(after.future).toEqual(before.future); expect(after.evaluations).toBe(0)
    expect(after.drafts[other]).toEqual(before.drafts[other])
    expect(after.drafts[owner]).toMatchObject({ dirty: true, baseline: before.drafts[owner].baseline, revision: 4 })
    expect(after.drafts[owner].plan.items).toContainEqual({ typeId: 910008, kind: 'implant', slot: 8 })
    expect(after.drafts[owner].plan.items).toContainEqual({ typeId: 920002, kind: 'booster', slot: 2 })
    expect(after.drafts[owner].plan.items.some((i: { typeId: number }) => i.typeId === 910002)).toBe(fill)
    await summary.focus(); await summary.press('Shift+F10')
    await expect(empty).toBeDisabled()
    if (fill) { await expect(full).toBeEnabled(); await expect(full).toContainText(t('en', 'loadouts.setCounts', { replace: '1', install: '0' })) }
    else await expect(full).toBeDisabled()
    await menu.press('Escape'); await expect(summary).toBeFocused()
    // Dirty navigation Cancel retains the exact independent set projection.
    if (owner === 'fitting') await page.keyboard.press('Escape')
    await page.locator('header a[href="#library"]').click()
    await page.locator('.plan-confirm[open]').getByRole('button', { name: t('en', 'workbenchTitle.cancel'), exact: true }).click()
    expect((await snapshot(page)).drafts[owner]).toEqual(after.drafts[owner])
  })
}

for (const mode of ['incomplete', 'duplicate', 'unavailable', 'fixture'] as const) {
  test(`quiet set ${mode} is not advertised as a recognized complete set`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const panel = await prepare(page, 'characters', 'dark', mode)
    await expect(panel.locator('.boundary').filter({ hasText: t('en', 'loadouts.setsLoading') })).toHaveCount(0)
    await expect(panel.locator('[data-implant-set]')).toHaveCount(0)
    if (mode === 'incomplete' || mode === 'duplicate') await expect(panel.locator('[data-type-id]')).toHaveCount(mode === 'incomplete' ? 5 : 6)
    else await expect(panel).toContainText(t('en', 'loadouts.setsUnavailable'))
    expect((await snapshot(page)).drafts.characters.dirty).toBe(false)
  })
}

for (const failure of ['rejected', 'changed'] as const) {
  test(`quiet set activation ${failure} preserves the entire draft and unavailable diagnostics`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const panel = await prepare(page, 'characters'), summary = panel.locator('[data-implant-set]')
    await expect(summary).toBeVisible()
    const before = await snapshot(page)
    await page.evaluate(failure => { (window as unknown as FixtureState).activation = failure }, failure)
    await summary.press('Shift+F10')
    await panel.locator('.implant-set-menu button').first().click()
    await expect(panel.locator('.plan-editor')).toContainText(t('en', 'loadouts.setsUnavailable'))
    await expect(panel).not.toContainText('private diagnostics')
    expect(await snapshot(page)).toEqual(before)
  })
}

for (const change of ['draft', 'baseline', 'catalog', 'hidden'] as const) {
  test(`quiet set delayed activation cannot overwrite a ${change} destination`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const panel = await prepare(page, 'characters'), summary = panel.locator('[data-implant-set]')
    await expect(summary).toBeVisible()
    await page.evaluate(() => { (window as unknown as FixtureState).activation = 'delayed' })
    await summary.press('Shift+F10'); await panel.locator('.implant-set-menu button').first().click()
    await expect(panel.locator('.loadout-plans')).toHaveAttribute('aria-busy', 'true')
    await expect(panel.locator('[data-type-id]').first()).toBeDisabled()
    await summary.press('Shift+F10'); await expect(panel.locator('.implant-set-menu')).not.toBeVisible()
    await page.evaluate(async change => {
      const path = '/src/lib/loadouts/draft.svelte.ts', storePath = '/src/lib/workbench/store.svelte.ts'
      const { loadoutDrafts } = await import(/* @vite-ignore */ path), { workbench } = await import(/* @vite-ignore */ storePath)
      if (change === 'draft') loadoutDrafts.characters.plan!.name = 'Late owner edit'
      if (change === 'baseline') loadoutDrafts.characters.baseRevision = 99
      if (change === 'catalog') workbench.catalogClient = { ...workbench.catalogClient }
    }, change)
    if (change === 'hidden') await page.locator('#skills-tab').click()
    const before = await snapshot(page)
    await page.evaluate(() => (window as unknown as FixtureState).releaseSet())
    await expect.poll(async () => (await snapshot(page)).drafts.characters.busy).toBe(false)
    const after = await snapshot(page)
    before.drafts.characters.busy = false
    expect(after).toEqual(before)
  })
}

test('quiet set member context menu supports keyboard traversal, dismissal, focus and single install', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  const panel = await prepare(page, 'characters'), row = panel.locator('[data-type-id="900001"]')
  await expect(panel.locator('[data-implant-set]')).toBeVisible()
  await row.focus(); await row.press('Shift+F10')
  const menu = panel.locator('.implant-set-menu'), buttons = menu.getByRole('menuitem')
  await expect(buttons).toHaveCount(3); await expect(buttons.first()).toBeFocused()
  await page.keyboard.press('End'); await expect(buttons.last()).toBeFocused()
  await page.keyboard.press('Home'); await expect(buttons.first()).toBeFocused()
  await page.keyboard.press('ArrowDown'); await expect(buttons.nth(1)).toBeFocused()
  await page.keyboard.press('ArrowUp'); await expect(buttons.first()).toBeFocused()
  await page.keyboard.press('Escape'); await expect(row).toBeFocused()
  await row.press('ContextMenu'); await page.keyboard.press('Tab'); await expect(menu).not.toBeVisible()
  await row.click({ button: 'right' }); await panel.locator('b').first().click(); await expect(menu).not.toBeVisible()
  await row.press('Shift+F10'); await buttons.first().click()
  await expect(panel.locator('[data-implant-set]')).toContainText('1/6')
  expect((await snapshot(page)).evaluations).toBe(0)
})

for (const owner of ['characters', 'fitting'] as const) for (const theme of ['dark', 'light']) {
  test(`quiet set ${owner}/${theme} measured equivalent-shell public summary/menu styles and overflow`, async ({ page, context }, info) => {
    test.skip(info.project.name !== 'new')
    const panel = await prepare(page, owner, theme), summary = panel.locator('[data-implant-set]')
    await expect(summary).toBeVisible(); await summary.press('Shift+F10')
    const probe = (element: Element) => {
      const css = getComputedStyle(element), small = getComputedStyle(element.querySelector('small')!)
      return { padding: css.padding, fontSize: css.fontSize, fontFamily: css.fontFamily, lineHeight: css.lineHeight, color: css.color, background: css.backgroundColor,
        small: { fontSize: small.fontSize, color: small.color, marginRight: small.marginRight, marginLeft: small.marginLeft, whiteSpace: small.whiteSpace } }
    }
    const old = await context.newPage()
    try {
      await old.route('**/*', route => route.abort())
      await old.setContent('<div class="plan-item-tree"><details class="implant-set" open><summary>High-grade P2cSynthetic<small>0/6</small></summary><button class="plan-browser-item"><span>High-grade P2cSynthetic Alpha</span><small>900001</small></button></details></div><div id="menu"><button><svg class="menu-action-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 15v5h16v-5M12 3v12m-4-4 4 4 4-4" /></svg><span class="menu-action-label">Install full set</span><small class="set-action-summary">Replace 1 · Install 5</small></button></div>')
      // Full frozen public CSS, not expected colors derived from the new tokens.
      const css = readFileSync('D:/AI/GPT6/EVE-FitLab/style.css', 'utf8')
      await old.evaluate(({ css, theme }) => { document.documentElement.lang = 'en'; document.body.classList.toggle('light', theme === 'light'); const style = document.createElement('style'); style.textContent = css; document.head.append(style) }, { css, theme })
      await old.locator('#menu button').focus()
      expect(await summary.evaluate(probe)).toEqual(await old.locator('summary').evaluate(probe))
      expect(await panel.locator('.implant-set-menu button').first().evaluate(probe)).toEqual(await old.locator('#menu button').evaluate(probe))
      const memberProbe = (el: Element) => {
        const css = getComputedStyle(el), name = getComputedStyle(el.querySelector('span')!), detail = getComputedStyle(el.querySelector('small')!)
        return { padding: css.padding, gap: css.gap, minHeight: css.minHeight, alignItems: css.alignItems,
          nameSize: name.fontSize, nameLine: name.lineHeight, detailSize: detail.fontSize, detailColor: detail.color }
      }
      expect(await panel.locator('[data-type-id="900001"]').evaluate(memberProbe)).toEqual(await old.locator('.plan-browser-item').evaluate(memberProbe))
      const menuBox = await panel.locator('.implant-set-menu').boundingBox()
      expect(menuBox!.width).toBe(250)
      await page.keyboard.press('Escape'); await expect(summary).toBeFocused()
      expect(await summary.evaluate(el => getComputedStyle(el).outlineStyle)).toBe('solid')
      await page.setViewportSize({ width: 360, height: 700 })
      await summary.click({ button: 'right' })
      expect(await panel.locator('.implant-set-menu').evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().left >= 0 && el.getBoundingClientRect().right <= innerWidth)).toBe(true)
    } finally { await old.close() }
  })
}

for (const locale of Object.keys(languages) as Language[]) for (const theme of ['dark', 'light']) {
  test(`quiet set ${locale}/${theme} keyed menu text and bounded long names`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const panel = await prepare(page, 'characters', theme, 'complete', '/#library', locale)
    const summary = panel.locator('[data-implant-set]')
    await expect(summary).toBeVisible(); await summary.press('Shift+F10')
    const menu = panel.locator('.implant-set-menu')
    await expect(menu.getByRole('menuitem', { name: t(locale, 'loadouts.setFull'), exact: true })).toBeVisible()
    await expect(menu.getByRole('menuitem', { name: t(locale, 'loadouts.setFill'), exact: true })).toBeVisible()
    expect(await menu.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await page.keyboard.press('Escape'); await expect(summary).toBeFocused()
    expect(await panel.locator('.catalog-list').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  })
}

test('native Electron set projection remains an unsaved input and native Cancel retains it', async ({ baseURL }, info) => {
  test.skip(info.project.name !== 'new')
  const directory = mkdtempSync(join(tmpdir(), 'newfitlab-sets-native-'))
  const env = Object.fromEntries(Object.entries(process.env).filter(([key, value]) => value !== undefined && !['ELECTRON_RUN_AS_NODE', 'FITLAB_ENGINE_DLL', 'FITLAB_MARKET_CONSENT'].includes(key))) as Record<string, string>
  Object.assign(env, { FITLAB_DEV_URL: baseURL!, FITLAB_GUI_DATA_ROOT: directory, FITLAB_ENGINE_EXECUTABLE: '__unavailable_synthetic_sets_engine__' })
  await runOwnedElectron(() => _electron.launch({ args: ['.'], env }), async app => {
    const page = await app.firstWindow()
    await page.waitForURL(url => url.origin === new URL(baseURL!).origin)
    const panel = await prepare(page, 'fitting', 'dark', 'complete', new URL('/#library', baseURL).href)
    await expect(panel.locator('[data-implant-set]')).toBeVisible()
    const before = await snapshot(page)
    await panel.locator('[data-implant-set]').press('Shift+F10'); await panel.locator('.implant-set-menu button').first().click()
    await expect(panel.locator('[data-implant-set]')).toContainText('6/6')
    await page.keyboard.press('Escape')
    await page.locator('.window-close').click()
    const consent = page.locator('#loadout-quit-dialog')
    await expect(consent).toBeVisible(); await consent.locator('[data-loadout-quit-choice="cancel"]').click()
    const after = await snapshot(page)
    expect(after.drafts.fitting.dirty).toBe(true); expect(after.library).toBe(before.library)
    expect(after.fitting).toEqual(before.fitting); expect(after.past).toEqual(before.past); expect(after.evaluations).toBe(0)
    // Native shell + synthetic metadata only; real Host/full gates stay required.
  })
})
