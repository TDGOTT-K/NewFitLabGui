import { expect, test, type Locator, type Page } from '@playwright/test'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { t } from '../../src/lib/i18n/keyed/messages'
import { observePlanLibrarySetup } from '../helpers/plan-library-setup'

type Surface = 'characters' | 'fitting'
type Problem = 'corrupt' | 'unavailable' | 'write-failed'
type Effects = { writes: number; catalog: number; evaluations: number }
const key = 'newfitlab.gui.loadouts.v1'
const plans = [{ id: 'synthetic-name-alpha', name: 'Fixture Alpha', items: [] },
  { id: 'synthetic-name-beta', name: 'Fixture Beta', items: [] }]
const librarySetups = new WeakMap<Page, ReturnType<typeof observePlanLibrarySetup>>()

test.afterEach(async ({ page }, info) => {
  const setup = librarySetups.get(page)
  if (!setup) return
  librarySetups.delete(page)
  try {
    // The existing failed-run retainer inventories test-results. The case's
    // original failure still governs the result even if evidence is unavailable.
    await setup.retain(info.status !== info.expectedStatus, () => info.outputPath('plan-naming-library-setup.json'))
  } catch {
    console.warn('Plan naming Library setup diagnostic could not be retained')
  }
})

// Synthetic GUI library + negative-only bridge. No successful Host response,
// canonical metadata, calculations, private saves or native acceptance claim.
async function prepare(page: Page, surface: Surface, locale: Language, theme: string, problem?: Problem) {
  const setup = observePlanLibrarySetup(page, test.info().project.use.baseURL)
  librarySetups.set(page, setup)
  const raw = problem === 'corrupt' ? '{synthetic invalid library' : JSON.stringify({ version: 1, revision: 7, plans })
  await page.addInitScript(({ key, raw, locale, theme, problem }) => {
    localStorage.setItem(key, raw)
    localStorage.setItem('fitlab-language', locale); localStorage.setItem('fitlab.theme', theme)
    const effects = { writes: 0, catalog: 0, evaluations: 0 }
    const get = Storage.prototype.getItem, set = Storage.prototype.setItem
    Object.assign(window, { planNameEffects: effects, planNameRaw: () => get.call(localStorage, key) })
    Storage.prototype.getItem = function (name) {
      if (this === localStorage && name === key && problem === 'unavailable') throw new Error('synthetic unavailable')
      return get.call(this, name)
    }
    Storage.prototype.setItem = function (name, value) {
      if (this === localStorage && name === key) {
        effects.writes++
        if (problem === 'write-failed') throw new Error('synthetic quota failure')
      }
      set.call(this, name, value)
    }
    Object.assign(window, { planNameInitComplete: true })
  }, { key, raw, locale, theme, problem })
  setup.startNavigation()
  const navigation = await page.goto('/#library')
  setup.waitForFirstRow(navigation?.status() ?? null)
  await page.locator('.library-row').first().click()
  setup.stop()
  librarySetups.delete(page)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const effects = (window as unknown as { planNameEffects: Effects }).planNameEffects
    const unavailable = async () => { effects.catalog++; return { status: 'unavailable', reason: 'synthetic-unavailable' } }
    workbench.catalogClient = { source: 'unavailable', search: async () => {
      effects.catalog++; return { source: 'unavailable', items: [], unavailable: 'synthetic-unavailable' }
    }, type: unavailable, rack: unavailable, charges: unavailable, requirements: unavailable, loadout: unavailable }
    workbench.engineClient = { evaluateFit: async () => { effects.evaluations++; throw new Error('synthetic-unavailable') } }
  })
  if (surface === 'characters') {
    await page.locator('header a[href="#characters"]').click(); await page.locator('#plans-tab').click()
  } else await openPlanManager(page)
  const root = page.locator(surface === 'characters'
    ? '#plans-panel .connected-plans .loadout-plans' : '.loadout-dialog .loadout-plans')
  await expect(root).toBeVisible()
  await expect(root.locator('.plan-browser [role="alert"]')).toBeVisible()
  if (surface === 'fitting') await expect(page.locator('#tree')).toHaveAttribute('aria-busy', 'false')
  expect(await page.locator('html').evaluate(node => node.classList.contains('light'))).toBe(theme === 'light')
  return root
}
async function openPlanManager(page: Page) {
  await page.locator('#implant-config').click()
  await page.locator('#plan-picker .loadout-manage').click()
}
async function state(page: Page, surface: Surface) {
  return page.evaluate(async surface => {
    const path = '/src/lib/loadouts/draft.svelte.ts'
    const editor = (await import(/* @vite-ignore */ path)).loadoutDrafts[surface]
    return JSON.parse(JSON.stringify({ plan: editor.plan, baseline: editor.baseline, revision: editor.baseRevision, dirty: editor.dirty }))
  }, surface)
}
async function sideEffects(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const fixture = window as unknown as { planNameEffects: Effects; planNameRaw(): string | null }
    return { raw: fixture.planNameRaw(), input: JSON.stringify(workbench.input),
      past: workbench.past.length, future: workbench.future.length, effects: { ...fixture.planNameEffects } }
  })
}
async function fullSelection(input: Locator) {
  await expect(input).toBeFocused()
  const value = await input.inputValue()
  expect(await input.evaluate(node => [(node as HTMLInputElement).selectionStart, (node as HTMLInputElement).selectionEnd]))
    .toEqual([0, value.length])
}
const field = (root: Locator, locale: Language) => root.getByRole('textbox', { name: t(locale, 'loadouts.name'), exact: true })
const edit = (root: Locator, locale: Language) => root.getByRole('button', { name: t(locale, 'loadouts.editName'), exact: true })
const newPlan = (root: Locator) => root.locator('.plan-library').getByRole('button', { name: t('en', 'loadouts.new'), exact: true })

for (const locale of Object.keys(languages) as Language[]) for (const theme of ['dark', 'light']) {
  for (const surface of ['characters', 'fitting'] as const) test(`plan name transaction ${surface}/${locale}/${theme}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const root = await prepare(page, surface, locale, theme)
    await root.locator('.plan-list button').filter({ hasText: 'Fixture Alpha' }).click()
    const before = await state(page, surface), effects = await sideEffects(page), input = field(root, locale)
    await expect(root.locator('.plan-name-row h2')).toHaveText('Fixture Alpha')
    await expect(input).toHaveCount(0)
    await edit(root, locale).focus(); await edit(root, locale).press('Enter'); await fullSelection(input)
    // Typing is a buffer, not an immediate model/dirty edit.
    await input.pressSequentially('Canceled Alpha')
    expect(await state(page, surface)).toEqual(before)
    await input.press('Escape')
    await expect(edit(root, locale)).toBeFocused()
    await expect(root).toBeVisible() // Escape did not close the fitting dialog.
    expect(await state(page, surface)).toEqual(before)
    for (const gesture of ['Enter', 'blur']) {
      await edit(root, locale).click(); await fullSelection(input); await input.fill('   ')
      if (gesture === 'Enter') { await input.press('Enter'); await expect(edit(root, locale)).toBeFocused() }
      else await root.locator('.plan-library input').click()
      await expect(input).toHaveCount(0)
      expect(await state(page, surface)).toEqual(before)
    }
    // The heading itself is an accessible alternate entry.
    await root.locator('.plan-name-heading').click(); await fullSelection(input)
    await input.fill('  Renamed Alpha  '); await input.press('Enter')
    await expect(edit(root, locale)).toBeFocused()
    await expect(root.locator('.plan-name-row h2')).toHaveText('Renamed Alpha')
    const changed = await state(page, surface)
    expect(changed).toEqual({ ...before, plan: { ...before.plan, name: 'Renamed Alpha' }, dirty: true })
    await edit(root, locale).click(); await input.fill('Canceled dirty'); await input.press('Escape')
    expect(await state(page, surface)).toEqual(changed)
    await edit(root, locale).click(); await input.fill('  Blurred Alpha  ')
    await root.locator('.plan-library input').click()
    await expect(root.locator('.plan-library input')).toBeFocused() // No blur focus steal.
    await expect(root.locator('.plan-name-row h2')).toHaveText('Blurred Alpha')
    const blurred = await state(page, surface)
    await edit(root, locale).click(); await input.fill('Composing Alpha')
    for (const key of ['Enter', 'Escape']) {
      await input.dispatchEvent('keydown', { key, isComposing: true, bubbles: true, cancelable: true })
      await expect(input).toBeFocused(); expect(await state(page, surface)).toEqual(blurred)
    }
    await input.press('Enter')
    await expect(root.locator('.plan-name-row h2')).toHaveText('Composing Alpha')
    expect(await sideEffects(page)).toEqual(effects)
  })
}

for (const theme of ['dark', 'light']) for (const surface of ['characters', 'fitting'] as const) {
  test(`New plan focus/selection and canceled naming/consent ${surface}/${theme}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const root = await prepare(page, surface, 'en', theme), effects = await sideEffects(page)
    const create = newPlan(root), input = field(root, 'en')
    await create.press('Enter'); await fullSelection(input)
    await expect(input).toHaveValue(t('en', 'loadouts.new'))
    const created = await state(page, surface)
    expect(created).toMatchObject({ plan: { name: t('en', 'loadouts.new'), items: [] }, baseline: '', revision: 7, dirty: true })
    expect(created.plan.id).not.toBe(plans[0].id)
    await input.fill('Canceled New'); await input.press('Escape')
    expect(await state(page, surface)).toEqual(created)
    await create.click()
    const confirmation = page.locator('.plan-confirm[open]')
    await expect(confirmation).toBeVisible()
    await confirmation.getByRole('button', { name: t('en', 'workbenchTitle.cancel'), exact: true }).click()
    expect(await state(page, surface)).toEqual(created)
    await expect(create).toBeFocused()
    // Selection cancellation also retains that independent unsaved draft.
    await root.locator('.plan-list button').first().click()
    await confirmation.getByRole('button', { name: t('en', 'workbenchTitle.cancel'), exact: true }).click()
    expect(await state(page, surface)).toEqual(created)
    await create.click()
    await confirmation.getByRole('button', { name: t('en', 'characters.confirm'), exact: true }).click()
    await fullSelection(input)
    expect((await state(page, surface)).plan.id).not.toBe(created.plan.id)
    await input.press('Escape')
    expect(await sideEffects(page)).toEqual(effects)
  })

  test(`plan name max80/opaque text ${surface}/${theme}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const root = await prepare(page, surface, 'en', theme)
    await root.locator('.plan-list button').first().click()
    const effects = await sideEffects(page), input = field(root, 'en')
    await edit(root, 'en').click(); await expect(input).toHaveAttribute('maxlength', '80')
    await input.pressSequentially('x'.repeat(81)); await expect(input).toHaveValue('x'.repeat(80))
    await input.press('Enter'); await expect(root.locator('.plan-name-row h2')).toHaveText('x'.repeat(80))
    await edit(root, 'en').click(); await input.fill('<b>{name} $&</b>'); await input.press('Enter')
    await expect(root.locator('.plan-name-row h2')).toHaveText('<b>{name} $&</b>')
    await expect(root.locator('.plan-name-row h2 b')).toHaveCount(0)
    expect(await sideEffects(page)).toEqual(effects)
  })

  test(`plan name owner replacement/busy gate ${surface}/${theme}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const root = await prepare(page, surface, 'en', theme)
    await root.locator('.plan-list button').first().click()
    const effects = await sideEffects(page), input = field(root, 'en')
    const other = surface === 'characters' ? 'fitting' : 'characters'
    const otherBefore = await state(page, other)
    await edit(root, 'en').click(); await input.fill('Stale buffer')
    await page.evaluate(async surface => {
      const path = '/src/lib/loadouts/draft.svelte.ts'
      const drafts = (await import(/* @vite-ignore */ path)).loadoutDrafts
      // Same ID, different draft object. The unrelated workspace is untouched.
      drafts[surface].plan = { ...drafts[surface].plan, name: 'Replacement owner' }
    }, surface)
    await expect(input).toHaveCount(0)
    await expect(root.locator('.plan-name-row h2')).toHaveText('Replacement owner')
    const replaced = await state(page, surface)
    await edit(root, 'en').click(); await input.fill('Busy buffer')
    await page.evaluate(async surface => {
      const path = '/src/lib/loadouts/draft.svelte.ts'; (await import(/* @vite-ignore */ path)).loadoutDrafts[surface].busy = true
    }, surface)
    await expect(input).toHaveCount(0); await expect(edit(root, 'en')).toBeDisabled()
    await expect(newPlan(root)).toBeDisabled()
    await edit(root, 'en').evaluate(node => (node as HTMLButtonElement).click())
    expect(await state(page, surface)).toEqual(replaced)
    expect(await state(page, other)).toEqual(otherBefore)
    expect(await sideEffects(page)).toEqual(effects)
  })

  test(`plan name inactive/reentry drops only uncommitted buffer ${surface}/${theme}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const root = await prepare(page, surface, 'en', theme)
    await root.locator('.plan-list button').first().click()
    const before = await state(page, surface), effects = await sideEffects(page)
    await edit(root, 'en').click(); await field(root, 'en').fill('Uncommitted hidden buffer')
    expect(await state(page, surface)).toEqual(before)
    expect(await sideEffects(page)).toEqual(effects)
    // Programmatic route change is not an Enter/blur naming commit.
    await page.evaluate(() => { location.hash = '#library' })
    await expect(root).not.toBeVisible()
    expect(await state(page, surface)).toEqual(before)
    if (surface === 'characters') {
      await page.locator('header a[href="#characters"]').click(); await page.locator('#plans-tab').click()
    } else {
      await page.locator('.library-row').first().click(); await openPlanManager(page)
    }
    await expect(root.locator('.plan-name-row h2')).toHaveText('Fixture Alpha')
    await expect(field(root, 'en')).toHaveCount(0)
    expect(await state(page, surface)).toEqual(before)
    // Normal route/catalog/fitting work may run on reentry, but not plan writes.
    const after = await sideEffects(page)
    expect(after.raw).toBe(effects.raw); expect(after.effects.writes).toBe(effects.effects.writes)
  })

  for (const problem of ['corrupt', 'unavailable', 'write-failed'] as const) test(`plan name ${problem} storage guard ${surface}/${theme}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const root = await prepare(page, surface, 'en', theme, problem), effects = await sideEffects(page)
    await newPlan(root).click()
    const input = field(root, 'en'); await fullSelection(input)
    await input.fill('  Independent unsaved name  '); await input.press('Enter')
    expect((await state(page, surface)).plan.name).toBe('Independent unsaved name')
    expect(await sideEffects(page)).toEqual(effects)
    const save = root.getByRole('button', { name: t('en', 'characters.save'), exact: true })
    if (problem === 'write-failed') {
      await save.click()
      await expect(root.locator('.plan-editor .plan-action-status')).toHaveText(t('en', 'loadouts.storageFailed'))
      expect((await sideEffects(page)).effects.writes).toBe(1)
    } else {
      await expect(save).toBeDisabled()
      await expect(root.locator('.plan-library [role="alert"]')).toHaveText(t('en', problem === 'corrupt'
        ? 'loadouts.libraryCorrupt' : 'loadouts.libraryUnavailable'))
    }
    expect((await sideEffects(page)).raw).toBe(effects.raw)
    expect((await state(page, surface)).dirty).toBe(true)
  })
}

for (const theme of ['dark', 'light']) test(`plan name computed styles, keyboard focus and overflow ${theme}`, async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  const root = await prepare(page, 'fitting', 'zh-CN', theme)
  const row = root.locator('.plan-name-row')
  const rename = edit(root, 'zh-CN')
  const input = field(root, 'zh-CN')
  for (const viewport of [{ width: 1440, height: 900 }, { width: 800, height: 700 }]) {
    await page.setViewportSize(viewport)
    expect(await row.locator('h2').evaluate(node => getComputedStyle(node).fontSize)).toBe('18px')
    await rename.press('Enter')
    await fullSelection(input)
    expect(await input.evaluate(node => {
      const colors = document.createElement('span')
      colors.style.cssText = 'color:var(--text);background:var(--bg);border-color:var(--line);'
      node.parentElement!.append(colors)
      const style = getComputedStyle(node), tokens = getComputedStyle(colors)
      const measured = {
        padding: style.padding, font: style.fontSize,
        usesTheme: style.color === tokens.color && style.backgroundColor === tokens.backgroundColor &&
          style.borderTopColor === tokens.borderTopColor,
        fits: node.getBoundingClientRect().width <= node.parentElement!.clientWidth,
      }
      colors.remove()
      return measured
    })).toEqual({ padding: '8px', font: '18px', usesTheme: true, fits: true })
    await input.press('Escape')
    await expect(rename).toBeFocused()
    expect(await rename.evaluate(node => {
      const rect = node.getBoundingClientRect(), style = getComputedStyle(node)
      return [rect.width, rect.height, style.outlineStyle]
    })).toEqual([25, 25, 'solid'])
  }
  await rename.press('Enter')
  await input.fill('A'.repeat(80)); await input.press('Enter')
  expect(await row.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true)
})
