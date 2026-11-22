import { expect, test, type Page } from '@playwright/test'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { t } from '../../src/lib/i18n/keyed/messages'
import { PLAN_LAYOUT_KEY, type PlanLayout } from '../../src/lib/loadouts/layout'

// Isolated synthetic GUI records and application responses.
const plans = [
  { id: 'synthetic-a', name: 'Opaque <b>{name} $&</b>', items: [{ typeId: 19540, kind: 'implant', slot: 1 }] },
  { id: 'synthetic-b', name: 'Second basic plan', items: [] },
]
async function setup(page: Page, locale: Language = 'en', theme = 'dark') {
  await page.addInitScript(({ plans, locale, theme }) => {
    localStorage.setItem('fitlab-language', locale); localStorage.setItem('fitlab.theme', theme)
    localStorage.setItem('newfitlab.gui.loadouts.v1', JSON.stringify({ version: 1, revision: 3, plans }))
  }, { plans, locale, theme })
  await page.goto('/#library'); await page.locator('.library-row').first().click()
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', draftPath = '/src/lib/loadouts/draft.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const { loadoutDrafts } = await import(/* @vite-ignore */ draftPath)
    loadoutDrafts.fitting.plan = { id: 'dirty', name: 'Retained unsaved editor', items: [] }
    loadoutDrafts.fitting.baseline = ''; loadoutDrafts.fitting.baseRevision = 3
    const state = window as unknown as { fail: boolean; pending: boolean; release?: () => void; requests: unknown[]; dismissed: boolean[] }
    state.fail = false; state.pending = false; state.requests = []; state.dismissed = []
    workbench.catalogClient = { source: 'engine',
      search: async () => ({ source: 'engine', items: [] }), type: async () => ({ status: 'unavailable', reason: 'synthetic' }),
      loadout: async () => ({ status: 'available', value: { kind: 'implant', slot: 1 } }),
      rack: async () => ({ status: 'unavailable', reason: 'synthetic' }), charges: async () => ({ status: 'available', value: [] }),
      requirements: async () => ({ status: 'available', value: [] }),
    }
    workbench.engineClient = { evaluateFit: async (input: unknown) => {
      state.requests.push(structuredClone(input)); state.dismissed.push(!document.querySelector('#plan-picker:popover-open'))
      if (state.pending) await new Promise<void>(resolve => { state.release = resolve })
      if (state.fail) throw new Error('private path token stderr')
      return { schemaVersion: 'fit-eval-v1', stats: { 'hp.shield': 123 }, items: {}, issues: [] }
    } }
  })
}
async function snapshot(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', draftPath = '/src/lib/loadouts/draft.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const { loadoutDrafts } = await import(/* @vite-ignore */ draftPath)
    return JSON.parse(JSON.stringify({ fitting: workbench.fitting, fit: workbench.fit, past: workbench.past, future: workbench.future,
      draft: loadoutDrafts.fitting.plan, baseline: loadoutDrafts.fitting.baseline, revision: loadoutDrafts.fitting.baseRevision,
      other: loadoutDrafts.characters.plan, library: localStorage.getItem('newfitlab.gui.loadouts.v1') }))
  })
}
const menu = (page: Page) => page.locator('#plan-picker')

for (const locale of Object.keys(languages) as Language[]) for (const theme of ['dark', 'light']) {
  test(`quick plan picker ${locale}/${theme}: local rows, search, keyboard, Escape and Manage`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    await setup(page, locale, theme)
    const before = await snapshot(page), trigger = page.locator('#implant-config')
    await trigger.press('Enter')
    await expect(trigger).toHaveAttribute('aria-expanded', 'true')
    await expect(menu(page).getByRole('textbox', { name: t(locale, 'planPicker.searchLabel') })).toBeFocused()
    await expect(menu(page).locator('[data-plan-id="synthetic-a"]')).toHaveText(plans[0]!.name)
    await expect(menu(page).locator('[data-plan-id="synthetic-a"] b')).toHaveCount(0)
    for (const row of await menu(page).locator('[data-plan-id]').all()) await expect(row).toHaveAttribute('aria-checked', 'false')
    await menu(page).locator('input').fill('  SECOND ')
    await expect(menu(page).locator('[data-plan-id="synthetic-a"]')).toBeHidden()
    await expect(menu(page).locator('[data-plan-id="synthetic-b"]')).toBeVisible()
    await page.keyboard.press('ArrowDown'); await expect(menu(page).locator('.loadout-clear')).toBeFocused()
    await page.keyboard.press('ArrowDown'); await expect(menu(page).locator('[data-plan-id="synthetic-b"]')).toBeFocused()
    await page.keyboard.press('ArrowDown'); await expect(menu(page).locator('.loadout-manage')).toBeFocused()
    await page.keyboard.press('ArrowDown'); await expect(menu(page).locator('.loadout-clear')).toBeFocused()
    await page.keyboard.press('ArrowUp'); await expect(menu(page).locator('.loadout-manage')).toBeFocused()
    await menu(page).locator('input').fill('not a match')
    await expect(menu(page).locator('button:visible')).toHaveCount(2)
    // The active old function adds no invented empty/no-match message.
    await expect(menu(page).getByRole('alert')).toHaveCount(0)
    expect(await snapshot(page)).toEqual(before)
    await page.keyboard.press('Escape'); await expect(menu(page)).toBeHidden(); await expect(trigger).toBeFocused()
    await trigger.click(); await expect(menu(page).locator('input')).toHaveValue('')
    await menu(page).locator('.loadout-manage').click()
    await expect(menu(page)).toBeHidden(); await expect(page.locator('.loadout-dialog')).toBeVisible()
    await expect(page.locator('.loadout-dialog').getByRole('textbox', { name: t(locale, 'loadouts.name'), exact: true })).toHaveValue('Retained unsaved editor')
    expect(await snapshot(page)).toEqual(before)
    await page.keyboard.press('Escape'); await expect(trigger).toBeFocused()
  })
}

test('quick picker saved/Clear use existing complete-candidate path and leave library and editor independent', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await setup(page)
  const before = await snapshot(page)
  await page.locator('#implant-config').click(); await menu(page).locator('[data-plan-id="synthetic-a"]').click()
  await expect(menu(page)).toBeHidden()
  await expect.poll(async () => (await snapshot(page)).fitting.input.implants).toEqual([19540])
  const applied = await snapshot(page)
  expect(applied.library).toBe(before.library); expect(applied.draft).toEqual(before.draft); expect(applied.other).toEqual(before.other)
  expect(await page.evaluate(() => (window as unknown as { dismissed: boolean[] }).dismissed.at(-1))).toBe(true)
  await page.locator('#implant-config').click()
  // Equal content is not an identity association; issue 261 is independent.
  await expect(menu(page).locator('[data-plan-id="synthetic-a"]')).toHaveAttribute('aria-checked', 'false')
  await expect(menu(page).locator('.loadout-clear')).toHaveAttribute('aria-checked', 'false')
  await menu(page).locator('.loadout-clear').click()
  await expect.poll(async () => (await snapshot(page)).fitting.input.implants).toEqual([])
  expect((await snapshot(page)).draft).toEqual(before.draft)
  expect((await snapshot(page)).library).toBe(before.library)
  await page.locator('#undo').click(); expect((await snapshot(page)).fitting.input.implants).toEqual([19540])
})

test('quick picker searches nested folder paths and reads the current layout on reopen', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await setup(page, 'fr')
  const layout: PlanLayout = { version: 1, revision: 5, folders: ['Flotte/Éclaireurs'], assignments: [
    { planId: 'synthetic-a', path: 'Flotte/Éclaireurs' },
    { planId: 'unrelated-plan', path: 'Flotte/Éclaireurs' },
  ] }
  const setLayout = (raw: string) => page.evaluate(({ key, raw }) => localStorage.setItem(key, raw), { key: PLAN_LAYOUT_KEY, raw })
  await setLayout(JSON.stringify(layout))
  const before = await snapshot(page), trigger = page.locator('#implant-config'), picker = menu(page)
  await trigger.click()
  const search = picker.getByRole('textbox', { name: t('fr', 'planPicker.searchLabel') })
  await expect(search).toBeFocused()
  await search.fill('  FLOTTE/ÉCLAIR  ')
  await expect(picker.locator('[data-plan-id]:visible')).toHaveCount(1)
  await expect(picker.locator('[data-plan-id="synthetic-a"]')).toBeVisible()
  await page.keyboard.press('Escape')
  const updated = JSON.stringify({ ...layout, revision: 6, assignments: [{ planId: 'synthetic-b', path: 'Flotte/Éclaireurs' }] })
  await setLayout(updated)
  await trigger.click()
  await expect(search).toHaveValue('')
  await search.fill('flotte/éclair')
  await expect(picker.locator('[data-plan-id]:visible')).toHaveCount(1)
  await expect(picker.locator('[data-plan-id="synthetic-b"]')).toBeVisible()
  await page.keyboard.press('Escape')
  expect(await page.evaluate(key => localStorage.getItem(key), PLAN_LAYOUT_KEY)).toBe(updated)
  expect(await snapshot(page)).toEqual(before)
})

for (const layoutFailure of ['corrupt', 'unavailable'] as const) {
  test(`quick picker ${layoutFailure} layout preserves name search and stored bytes`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    await setup(page)
    const raw = '{"version":2,"futureField":"retain exactly"}'
    await page.evaluate(({ key, raw, layoutFailure }) => {
      localStorage.setItem(key, raw)
      if (layoutFailure === 'unavailable') {
        const getItem = Storage.prototype.getItem
        Storage.prototype.getItem = function (name) {
          if (name === key) throw new Error('private path token stderr')
          return getItem.call(this, name)
        }
      }
    }, { key: PLAN_LAYOUT_KEY, raw, layoutFailure })
    const before = await snapshot(page), picker = menu(page)
    await page.locator('#implant-config').click()
    await expect(picker.getByRole('alert')).toHaveText(t('en', layoutFailure === 'corrupt' ? 'loadouts.layoutCorrupt' : 'loadouts.layoutUnavailable'))
    await picker.getByRole('textbox').fill('second')
    await expect(picker.locator('[data-plan-id="synthetic-a"]')).toBeHidden()
    await expect(picker.locator('[data-plan-id="synthetic-b"]')).toBeVisible()
    await page.keyboard.press('Escape')
    expect(await page.evaluate(key => localStorage[key], PLAN_LAYOUT_KEY)).toBe(raw)
    expect(await snapshot(page)).toEqual(before)
  })
}

test('quick picker read errors preserve bytes and hide private exception details', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await setup(page)
  await page.evaluate(() => localStorage.setItem('newfitlab.gui.loadouts.v1', '{broken'))
  const before = await snapshot(page)
  await page.locator('#implant-config').click()
  await expect(menu(page).getByRole('alert')).toHaveText(t('en', 'loadouts.libraryCorrupt'))
  await expect(menu(page).locator('button')).toHaveCount(1)
  await expect(menu(page).locator('.loadout-manage')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('.loadout-dialog')).toBeVisible()
  await expect(page.locator('.loadout-dialog').getByRole('textbox', { name: t('en', 'loadouts.name'), exact: true })).toHaveValue('Retained unsaved editor')
  expect(await snapshot(page)).toEqual(before)
  await page.keyboard.press('Escape')
  await expect(page.locator('.loadout-dialog')).toBeHidden()
  await page.evaluate(() => {
    const original = Storage.prototype.getItem
    Storage.prototype.getItem = function(key) { if (key === 'newfitlab.gui.loadouts.v1') throw new Error('private path token stderr'); return original.call(this, key) }
  })
  await page.locator('#implant-config').click()
  await expect(menu(page).getByRole('alert')).toHaveText(t('en', 'loadouts.libraryUnavailable'))
  await expect(menu(page)).not.toContainText(/private|path|token|stderr/)
})

test('quick picker successfully empty library retains Clear/Manage without an invented empty message', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await setup(page)
  await page.evaluate(() => localStorage.setItem('newfitlab.gui.loadouts.v1', JSON.stringify({ version: 1, revision: 0, plans: [] })))
  const before = await snapshot(page)
  await page.locator('#implant-config').click()
  await expect(menu(page).locator('input')).toBeFocused()
  await expect(menu(page).locator('[data-plan-id]')).toHaveCount(0)
  await expect(menu(page).locator('button:visible')).toHaveCount(2)
  await expect(menu(page).getByRole('alert')).toHaveCount(0)
  expect(await snapshot(page)).toEqual(before)
})

for (const failure of ['library-conflict', 'engine', 'metadata', 'immutable', 'owner-change'] as const) {
  test(`quick picker ${failure} cannot replace the fit or retained editor`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    await setup(page)
    if (failure === 'immutable') await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts'; (await import(/* @vite-ignore */ path)).workbench.fitting.share = { format: 'EVF4', name: 'Immutable', hullTypeId: 587 }
    })
    await page.locator('#implant-config').click(); await expect(menu(page).locator('input')).toBeFocused()
    if (failure === 'library-conflict') await page.evaluate(() => {
      const key = 'newfitlab.gui.loadouts.v1', data = JSON.parse(localStorage.getItem(key)!); data.revision++; localStorage.setItem(key, JSON.stringify(data))
    })
    if (failure === 'engine') await page.evaluate(() => { (window as unknown as { fail: boolean }).fail = true })
    if (failure === 'metadata') await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts'; (await import(/* @vite-ignore */ path)).workbench.catalogClient.loadout = async () => ({ status: 'unavailable', reason: 'synthetic' })
    })
    const before = await snapshot(page)
    if (failure === 'owner-change') {
      await page.evaluate(async () => { const path = '/src/lib/workbench/store.svelte.ts'; (await import(/* @vite-ignore */ path)).workbench.revision++ })
      await expect(menu(page)).toBeHidden()
    } else if (failure === 'immutable') await expect(menu(page).locator('[data-plan-id="synthetic-a"]')).toBeDisabled()
    else {
      await menu(page).locator('[data-plan-id="synthetic-a"]').click()
      await expect(page.locator('#implant-config')).toBeEnabled()
      await expect(page.locator('#message')).toContainText(t('en', failure === 'library-conflict' ? 'loadouts.conflict' : failure === 'metadata' ? 'loadouts.invalid' : 'fitting.queryFailed'))
    }
    expect(await snapshot(page)).toEqual(before)
  })
}

test('quick picker outside/hash dismissal and retained dirty Manage cancellation do not discard the plan', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await setup(page)
  const before = await snapshot(page)
  await page.locator('#implant-config').click()
  await page.locator('#editor-page h1').click()
  await expect(menu(page)).toBeHidden()
  await page.locator('#implant-config').click(); await menu(page).locator('.loadout-manage').click()
  await page.keyboard.press('Escape'); await page.locator('#fit-library').click()
  await expect(page.locator('.plan-confirm[open]')).toBeVisible()
  await page.locator('.plan-confirm[open]').getByRole('button', { name: t('en', 'workbenchTitle.cancel'), exact: true }).click()
  await expect(page.locator('.plan-confirm[open]')).toHaveCount(0)
  await expect(page.locator('#editor-page')).toBeVisible()
  expect(await snapshot(page)).toEqual(before)
  await page.locator('#implant-config').click()
  await page.evaluate(() => { location.hash = '#settings' })
  await expect(menu(page)).toHaveCount(0)
})

test('quick picker pending admission canceled by leaving cannot commit late', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await setup(page)
  await page.evaluate(() => { (window as unknown as { pending: boolean }).pending = true })
  const before = await snapshot(page)
  await page.locator('#implant-config').click(); await menu(page).locator('[data-plan-id="synthetic-a"]').click()
  await expect.poll(() => page.evaluate(() => typeof (window as unknown as { release?: unknown }).release)).toBe('function')
  await page.evaluate(() => { location.hash = '#library' })
  await expect(page.locator('#editor-page')).toHaveCount(0)
  await page.evaluate(() => { (window as unknown as { release(): void }).release() })
  expect(await snapshot(page)).toEqual(before)
})

for (const theme of ['dark', 'light']) {
  test(`quick picker sits by its trigger and stays within the viewport in ${theme}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    await setup(page, 'zh-CN', theme)
    const trigger = page.locator('#implant-config'), picker = menu(page)
    await trigger.click()
    await expect(picker.getByRole('textbox')).toBeFocused()
    const anchor = (await trigger.boundingBox())!, panel = (await picker.boundingBox())!
    expect(panel.y).toBeGreaterThanOrEqual(anchor.y + anchor.height)
    expect(panel.y - anchor.y - anchor.height).toBeLessThanOrEqual(12)
    expect(panel.x).toBeLessThan(anchor.x + anchor.width)
    expect(panel.x + panel.width).toBeGreaterThan(anchor.x)
    await page.setViewportSize({ width: 360, height: 420 })
    await expect.poll(() => picker.evaluate(node => {
      const { left, right, top, bottom } = node.getBoundingClientRect()
      return left >= 8 && right <= innerWidth - 8 && top >= 8 && bottom <= innerHeight - 8 && node.scrollWidth <= node.clientWidth
    })).toBe(true)
  })
}
