import { expect, test, type Page } from '@playwright/test'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { t } from '../../src/lib/i18n/keyed/messages'

// Synthetic EMPTY/basic records and catalog seams only. No old saves, live Host,
// benefit taxonomy, positive engine output or screenshot golden is implied.
async function prepare(page: Page, locale: Language, theme: string, owner: 'fitting' | 'characters') {
  await page.addInitScript(({ locale, theme }) => {
    localStorage.clear(); localStorage.setItem('fitlab-language', locale); localStorage.setItem('fitlab.theme', theme)
    localStorage.setItem('newfitlab.gui.loadouts.v1', JSON.stringify({ version: 1, revision: 4, plans: [{ id: 'empty', name: 'Synthetic empty plan', items: [] }] }))
  }, { locale, theme })
  await page.goto('/#library')
  await page.locator('.library-row').first().click()
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    workbench.catalogClient = {
      source: 'engine', search: async () => ({ source: 'engine', items: [] }),
      loadout: async () => ({ status: 'unavailable', reason: 'synthetic empty catalog' }),
      type: async () => ({ status: 'unavailable', reason: 'synthetic' }),
      rack: async () => ({ status: 'unavailable', reason: 'synthetic' }),
      charges: async () => ({ status: 'unavailable', reason: 'synthetic' }),
      requirements: async () => ({ status: 'unavailable', reason: 'synthetic' }),
    }
    const effects = { evaluations: 0, planWrites: 0 }
    Object.assign(window, { planBrowserEffects: effects })
    const set = Storage.prototype.setItem
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key === 'newfitlab.gui.loadouts.v1') effects.planWrites++
      set.call(this, key, value)
    }
    workbench.engineClient = { evaluateFit: async () => {
      effects.evaluations++
      throw new Error('Navigation must not evaluate')
    } }
  })
  if (owner === 'fitting') await openPlanManager(page)
  else { await page.locator('header a[href="#characters"]').click(); await page.locator('#plans-tab').click() }
  const root = page.locator(owner === 'fitting' ? '.loadout-dialog' : '#plans-panel')
  await root.locator('.plan-list button').click()
  return root
}
async function openPlanManager(page: Page) {
  await page.locator('#implant-config').click()
  await page.locator('#plan-picker .loadout-manage').click()
}
async function snapshot(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', draftPath = '/src/lib/loadouts/draft.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path), { loadoutDrafts } = await import(/* @vite-ignore */ draftPath)
    return JSON.stringify({ input: workbench.input, past: workbench.past, future: workbench.future,
      fitting: { plan: loadoutDrafts.fitting.plan, baseline: loadoutDrafts.fitting.baseline, revision: loadoutDrafts.fitting.baseRevision },
      characters: { plan: loadoutDrafts.characters.plan, baseline: loadoutDrafts.characters.baseline, revision: loadoutDrafts.characters.baseRevision },
      local: { ...localStorage }, session: { ...sessionStorage },
      effects: (window as unknown as { planBrowserEffects: { evaluations: number; planWrites: number } }).planBrowserEffects })
  })
}
for (const locale of Object.keys(languages) as Language[]) for (const theme of ['dark', 'light']) for (const owner of ['fitting', 'characters'] as const) {
  test(`plan browser independent empty navigation ${owner}/${locale}/${theme}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const root = await prepare(page, locale, theme, owner), browser = root.locator('.plan-browser')
    const search = browser.getByRole('textbox'), tabs = browser.locator('.plan-browser-tabs button')
    const slot = (kind: string, n: number) => root.locator(`[data-empty-kind="${kind}"][data-empty-slot="${n}"]`)
    await expect(root.locator('[data-empty-kind="implant"]')).toHaveCount(10)
    await expect(root.locator('[data-empty-kind="booster"]')).toHaveCount(3)
    await expect(browser).toContainText(t(locale, 'catalog.noMatches'))
    const before = await snapshot(page)
    await tabs.nth(1).click(); await search.fill('booster all')
    await tabs.nth(0).click(); await expect(search).toHaveValue(''); await search.fill('implant all')
    await slot('implant', 1).press('Enter'); await expect(search).toBeFocused(); await expect(search).toHaveValue('')
    await expect(slot('implant', 1)).toHaveAttribute('aria-pressed', 'true'); await search.fill('one')
    await slot('implant', 2).click(); await expect(search).toHaveValue(''); await search.fill('two')
    await slot('implant', 1).click(); await expect(search).toBeFocused(); await expect(search).toHaveValue('one')
    await browser.getByRole('button', { name: t(locale, 'loadouts.clearSlot'), exact: true }).click()
    await expect(search).toBeFocused()
    await expect(search).toHaveValue('implant all'); await expect(root.locator('[data-empty-slot][aria-pressed=true]')).toHaveCount(0)
    await slot('booster', 3).press('Space'); await expect(search).toBeFocused(); await expect(tabs.nth(1)).toHaveAttribute('aria-pressed', 'true')
    await search.fill('third'); await tabs.nth(1).click(); await expect(search).toHaveValue('booster all')
    await slot('booster', 3).click(); await expect(search).toHaveValue('third')
    expect(await snapshot(page)).toBe(before)
    expect(await root.locator('.plan-editor').getByText(t(locale, 'loadouts.draft'), { exact: true }).count()).toBe(0)
    expect(await root.evaluate(el => [...el.querySelectorAll<HTMLElement>('.plan-browser button,.plan-item-search,.plan-empty-slot')]
      .filter(node => node.scrollWidth > node.clientWidth || node.getBoundingClientRect().right > innerWidth).map(node => node.textContent))).toEqual([])
  })
}

test('plan browser keeps owner views independent through hide and route remount', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  const fitting = await prepare(page, 'en', 'dark', 'fitting')
  await fitting.locator('[data-empty-kind="booster"][data-empty-slot="3"]').click()
  await fitting.locator('.plan-item-search').fill('fitting third')
  const before = await snapshot(page)
  await page.keyboard.press('Escape'); await page.locator('header a[href="#characters"]').click(); await page.locator('#plans-tab').click()
  const characters = page.locator('#plans-panel')
  await characters.locator('.plan-list button').click()
  await expect(characters.locator('.plan-item-search')).toHaveValue('')
  await characters.locator('[data-empty-kind="implant"][data-empty-slot="2"]').click(); await characters.locator('.plan-item-search').fill('characters second')
  const returnLink = page.locator('header').getByRole('link', { name: t('en', 'shell.library'), exact: true })
  await expect(returnLink).toHaveAttribute('href', '#fitting')
  await returnLink.click()
  await page.locator('#fit-library').click()
  await page.locator('.library-row').first().click()
  await openPlanManager(page)
  await expect(fitting.locator('.plan-item-search')).toHaveValue('fitting third')
  await expect(fitting.locator('[data-empty-kind="booster"][data-empty-slot="3"]')).toHaveAttribute('aria-pressed', 'true')
  const after = JSON.parse(await snapshot(page)), original = JSON.parse(before)
  expect(after.input).toEqual(original.input); expect(after.past).toEqual(original.past); expect(after.local).toEqual(original.local)
  expect(after.fitting).toEqual(original.fitting)
})

test('plan browser rejects stale query pages and distinguishes metadata, empty and unavailable', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  const root = await prepare(page, 'en', 'dark', 'fitting'), browser = root.locator('.plan-browser')
  const before = await snapshot(page)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    const state = window as unknown as { releaseOld(): void; oldStarted: boolean }
    state.oldStarted = false
    const old = new Promise<void>(resolve => { state.releaseOld = resolve })
    const item = (typeId: number) => ({ typeId, name: 'Synthetic', englishName: 'Synthetic', groupId: 1, path: ['Category 20'] })
    workbench.catalogClient = { ...workbench.catalogClient, source: 'engine', search: async ({ query }: { query: string }) => {
      if (query === 'old') { state.oldStarted = true; await old; return { source: 'engine', items: [item(91)] } }
      if (query === 'missing') return { source: 'engine', items: [item(92)] }
      if (query === 'unavailable') return { source: 'unavailable', items: [] }
      if (query === 'error') throw new Error('private process detail')
      return { source: 'engine', items: [] }
    }, loadout: async (id: number) => id === 92 ? { status: 'unavailable', reason: 'synthetic' } : { status: 'available', value: { kind: 'implant', slot: 1 } } }
  })
  await browser.getByRole('textbox').fill('old'); await expect.poll(() => page.evaluate(() => (window as unknown as { oldStarted: boolean }).oldStarted)).toBe(true)
  await browser.getByRole('textbox').fill('missing'); await expect(browser).toContainText(t('en', 'loadouts.slotMetadataUnavailable'))
  await page.evaluate(() => (window as unknown as { releaseOld(): void }).releaseOld())
  await expect(browser.locator('[data-type-id]')).toHaveCount(0); await expect(browser.getByText(t('en', 'catalog.noMatches'), { exact: true })).toHaveCount(0)
  await browser.getByRole('textbox').fill('empty'); await expect(browser).toContainText(t('en', 'catalog.noMatches'))
  await browser.getByRole('textbox').fill('unavailable'); await expect(browser.locator('[role=alert]')).toHaveText(t('en', 'characters.plansCatalogUnavailable'))
  await expect(browser.getByText(t('en', 'catalog.noMatches'), { exact: true })).toHaveCount(0)
  await browser.getByRole('textbox').fill('error'); await expect(browser.locator('[role=alert]')).toHaveText(t('en', 'fitting.queryFailed'))
  await expect(browser).not.toContainText('private process detail')
  await page.evaluate(async () => { const path = '/src/lib/workbench/store.svelte.ts'; const { workbench } = await import(/* @vite-ignore */ path); workbench.catalogClient = { ...workbench.catalogClient, loadout: undefined } })
  await expect(browser).toContainText(t('en', 'characters.plansCatalogUnavailable'))
  await root.locator('[data-empty-kind="booster"][data-empty-slot="3"]').click(); await expect(browser.getByRole('textbox')).toBeFocused()
  expect(await snapshot(page)).toBe(before)
})

test('plan browser rejects replaced-client metadata and retains only verified rows with view-local scroll', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  const root = await prepare(page, 'en', 'dark', 'fitting'), browser = root.locator('.plan-browser')
  const before = await snapshot(page)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    const state = window as unknown as { releaseMetadata(): void; metadataStarted: boolean }
    state.metadataStarted = false
    const pending = new Promise<void>(resolve => { state.releaseMetadata = resolve })
    workbench.catalogClient = { ...workbench.catalogClient, search: async () => ({ source: 'engine', items: [{ typeId: 91, name: 'Synthetic old client', englishName: 'Synthetic old client', groupId: 1, path: ['Category 20'] }] }),
      loadout: async () => { state.metadataStarted = true; await pending; return { status: 'available', value: { kind: 'implant', slot: 1 } } } }
  })
  await expect.poll(() => page.evaluate(() => (window as unknown as { metadataStarted: boolean }).metadataStarted)).toBe(true)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    workbench.catalogClient = { ...workbench.catalogClient, search: async () => ({ source: 'engine', items: Array.from({ length: 60 }, (_, n) => ({ typeId: 100 + n, name: 'Synthetic not taxonomy', englishName: `Synthetic ${n}`, groupId: 1, path: ['Category 20'] })) }),
      loadout: async (id: number) => id === 159 ? { status: 'unavailable', reason: 'synthetic missing' } : { status: 'available', value: { kind: id < 130 ? 'implant' : 'booster', slot: id % 3 + 1 } } }
    ;(window as unknown as { releaseMetadata(): void }).releaseMetadata()
  })
  await expect(browser.locator('[data-type-id]')).toHaveCount(30)
  await expect(browser.locator('[data-type-id="91"]')).toHaveCount(0)
  await expect(browser).toContainText(t('en', 'loadouts.slotMetadataUnavailable'))
  const list = browser.locator('.catalog-list')
  await list.evaluate(el => { el.style.maxHeight = '100px'; el.style.flex = '0 0 100px'; el.scrollTop = 100; el.dispatchEvent(new Event('scroll')) })
  await browser.locator('.plan-browser-tabs button').nth(1).click(); await expect(browser.locator('[data-type-id]')).toHaveCount(29)
  await expect.poll(() => list.evaluate(el => el.scrollTop)).toBe(0)
  await browser.locator('.plan-browser-tabs button').nth(0).click(); await expect(browser.locator('[data-type-id]')).toHaveCount(30)
  await expect.poll(() => list.evaluate(el => el.scrollTop)).toBe(100)
  await root.locator('[data-empty-kind="implant"][data-empty-slot="2"]').click()
  await expect(browser.locator('[data-type-id]')).toHaveCount(10)
  expect(await browser.locator('[data-type-id]').evaluateAll(elements => elements.map(el => Number(el.getAttribute('data-type-id'))).every(id => id < 130 && id % 3 === 1))).toBe(true)
  expect(await snapshot(page)).toBe(before)
})

test('Characters missing catalog capability retains query-only navigation and unavailable editor boundary', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  const root = await prepare(page, 'en', 'light', 'characters')
  const before = await snapshot(page)
  await page.evaluate(async () => { const path = '/src/lib/workbench/store.svelte.ts'; const { workbench } = await import(/* @vite-ignore */ path); workbench.catalogClient = { ...workbench.catalogClient, loadout: undefined } })
  await page.setViewportSize({ width: 420, height: 600 })
  const browser = root.locator('.plan-workspace .plan-browser')
  await expect(browser).toContainText(t('en', 'characters.plansCatalogUnavailable'))
  await browser.locator('.plan-browser-tabs button').nth(1).click(); await browser.getByRole('textbox').fill('unavailable booster query')
  await browser.locator('.plan-browser-tabs button').nth(0).click(); await expect(browser.getByRole('textbox')).toHaveValue('')
  await browser.locator('.plan-browser-tabs button').nth(1).click(); await expect(browser.getByRole('textbox')).toHaveValue('unavailable booster query')
  await expect(root.locator('.plan-workspace .plan-editor')).toContainText(t('en', 'characters.plansUnavailable'))
  await expect(browser.locator('[data-type-id]')).toHaveCount(0)
  expect(await root.locator('.plan-workspace').evaluate(workspace => {
    const bounds = (selector: string) => workspace.querySelector(selector)!.getBoundingClientRect()
    const library = bounds('.plan-library'), browser = bounds('.plan-browser'), editor = bounds('.plan-editor')
    return library.width === workspace.clientWidth && library.bottom === browser.top && browser.bottom === editor.top &&
      workspace.scrollWidth <= workspace.clientWidth
  })).toBe(true)
  expect(await snapshot(page)).toBe(before)
})

for (const owner of ['fitting', 'characters'] as const) for (const theme of ['dark', 'light']) {
  test(`plan browser uses visible pressed and keyboard focus states ${owner}/${theme}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const root = await prepare(page, 'en', theme, owner)
    const browser = root.locator('.plan-browser')
    const slot = root.getByRole('button', { name: t('en', 'loadouts.chooseSlot', { kind: t('en', 'loadouts.implant'), slot: 1 }), exact: true })
    const search = browser.getByRole('textbox')
    const accents = await browser.evaluate(el => {
      const probe = document.createElement('span')
      probe.style.color = 'var(--accent)'
      probe.style.background = 'var(--row)'
      el.append(probe)
      const { color, backgroundColor } = getComputedStyle(probe)
      probe.remove()
      return { color, backgroundColor }
    })
    const currentKind = browser.locator('.plan-browser-tabs [aria-pressed="true"]')
    await expect(currentKind).toHaveCSS('color', accents.color)
    await expect(currentKind).toHaveCSS('background-color', accents.backgroundColor)
    await expect(slot).toHaveAttribute('aria-pressed', 'false')
    await slot.press('Enter')
    await expect(slot).toHaveAttribute('aria-pressed', 'true')
    await expect(slot).toHaveCSS('border-top-color', accents.color)
    await expect(search).toBeFocused()
    await slot.focus()
    await expect(slot).toHaveCSS('outline-style', 'solid')
    await expect(slot).toHaveCSS('outline-color', accents.color)
    await browser.getByRole('button', { name: t('en', 'loadouts.clearSlot'), exact: true }).press('Enter')
    await expect(search).toBeFocused()
    for (const width of [1000, 650, 460]) {
      await page.setViewportSize({ width, height: 900 })
      expect(await slot.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
  })
}
