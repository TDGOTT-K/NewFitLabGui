import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { t } from '../../src/lib/i18n/keyed/messages'

type Surface = 'characters' | 'fitting'
type Problem = 'corrupt' | 'unavailable' | 'write-failed'
type Effects = { writes: number; catalog: number; evaluations: number }
const key = 'newfitlab.gui.loadouts.v1'
const plans = [{ id: 'synthetic-name-alpha', name: 'Fixture Alpha', items: [] },
  { id: 'synthetic-name-beta', name: 'Fixture Beta', items: [] }]

// Synthetic GUI library + negative-only bridge. No successful Host response,
// canonical metadata, calculations, private saves or native acceptance claim.
async function prepare(page: Page, surface: Surface, locale: Language, theme: string, problem?: Problem) {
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
  }, { key, raw, locale, theme, problem })
  await page.goto('/#library'); await page.locator('.library-row').first().click()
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
  } else await page.locator('#implant-config').click()
  const root = page.locator(surface === 'characters'
    ? '#plans-panel .connected-plans .loadout-plans' : '.loadout-dialog .loadout-plans')
  await expect(root).toBeVisible()
  await expect(root.locator('.plan-browser [role="alert"]')).toBeVisible()
  if (surface === 'fitting') await expect(page.locator('#tree')).toHaveAttribute('aria-busy', 'false')
  expect(await page.locator('html').evaluate(node => node.classList.contains('light'))).toBe(theme === 'light')
  return root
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
    const create = root.getByRole('button', { name: t('en', 'loadouts.new'), exact: true }), input = field(root, 'en')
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
    await expect(root.getByRole('button', { name: t('en', 'loadouts.new'), exact: true })).toBeDisabled()
    await edit(root, 'en').evaluate(node => (node as HTMLButtonElement).click())
    expect(await state(page, surface)).toEqual(replaced)
    expect((await state(page, surface === 'characters' ? 'fitting' : 'characters')).plan).toBeNull()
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
      await page.locator('.library-row').first().click(); await page.locator('#implant-config').click()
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
    await root.getByRole('button', { name: t('en', 'loadouts.new'), exact: true }).click()
    const input = field(root, 'en'); await fullSelection(input)
    await input.fill('  Independent unsaved name  '); await input.press('Enter')
    expect((await state(page, surface)).plan.name).toBe('Independent unsaved name')
    expect(await sideEffects(page)).toEqual(effects)
    const save = root.getByRole('button', { name: t('en', 'characters.save'), exact: true })
    if (problem === 'write-failed') {
      await save.click()
      await expect(root.locator('.plan-editor [role="status"]')).toHaveText(t('en', 'loadouts.storageFailed'))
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

for (const theme of ['dark', 'light']) test(`plan name frozen-public computed styles/focus/overflow ${theme}`, async ({ page, context }, info) => {
  test.skip(info.project.name !== 'new')
  const source = readFileSync('D:/AI/GPT6/EVE-FitLab/loadout-manager.js')
  expect(createHash('sha256').update(source).digest('hex')).toBe('f5c6f7dd32238bf6b475402fc299c3490873e80bc53bd881c35fd01eacbc81e2')
  const template = source.toString('utf8').match(/<div class="plan-name-row fit-name-row">([\s\S]*?)<\/div><span class="plan-dirty">/u)?.[1]
  expect(template).toBeTruthy()
  const markup = template!.replace("'+esc(draft.name)+'", 'Fixture Alpha')
  expect(markup).not.toContain("'+")
  const css = readFileSync('D:/AI/GPT6/EVE-FitLab/style.css', 'utf8')
  const root = await prepare(page, 'fitting', 'zh-CN', theme)
  await root.locator('.plan-list button').first().click()
  const old = await context.newPage()
  const measure = (node: Element) => {
    const s = getComputedStyle(node), r = node.getBoundingClientRect()
    return { width: r.width, height: r.height, font: s.font, padding: s.padding, margin: s.margin,
      color: s.color, background: s.backgroundColor, border: s.border, radius: s.borderRadius,
      outline: s.outline, outlineOffset: s.outlineOffset, boxSizing: s.boxSizing }
  }
  try {
    // Static public markup + full CSS only. No old rename/manager/storage/Host
    // code runs; equal width comes from the current frame, not a golden size.
    await old.route('**/*', route => route.abort())
    await old.setContent(`<div class="plan-editor" style="padding:0"><div class="plan-toolbar"><div class="plan-name-row fit-name-row">${markup}</div></div></div>`)
    await old.evaluate(({ css, theme }) => {
      const style = document.createElement('style'); style.textContent = css; document.head.append(style)
      document.body.classList.toggle('light', theme === 'light')
    }, { css, theme })
    for (const viewport of [{ width: 1440, height: 900 }, { width: 420, height: 700 }]) {
      await page.setViewportSize(viewport)
      const width = (await root.locator('.plan-name-row').boundingBox())!.width
      await old.locator('.plan-toolbar').evaluate((node, width) => { (node as HTMLElement).style.width = `${width}px` }, width)
      await page.evaluate(() => (document.activeElement as HTMLElement)?.blur())
      await old.evaluate(() => (document.activeElement as HTMLElement)?.blur())
      await page.mouse.move(0, 0); await old.mouse.move(0, 200)
      expect(await root.locator('.plan-name-row h2').evaluate(measure)).toEqual(await old.locator('h2').evaluate(measure))
      expect(await edit(root, 'zh-CN').evaluate(measure)).toEqual(await old.locator('[data-rename]').evaluate(measure))
      await edit(root, 'zh-CN').click(); const input = field(root, 'zh-CN'); await fullSelection(input)
      await old.evaluate(() => {
        const input = document.createElement('input'); input.className = 'fit-name-input plan-name-input'
        input.maxLength = 80; input.value = 'Fixture Alpha'
        document.querySelectorAll<HTMLElement>('h2,[data-rename]').forEach(node => { node.hidden = true })
        document.querySelector('.plan-name-row')!.append(input); input.focus(); input.select()
      })
      expect(await input.evaluate(measure)).toEqual(await old.locator('.plan-name-input:not([hidden])').evaluate(measure))
      await expect(input).toBeFocused()
      expect(await input.evaluate(node => node.scrollWidth > node.clientWidth + 1)).toBe(false)
      await input.press('Escape')
      await old.evaluate(() => {
        // End the static-only view without removing any filesystem fixture.
        document.querySelector<HTMLInputElement>('.plan-name-input:not([hidden])')!.hidden = true
        document.querySelectorAll<HTMLElement>('h2,[data-rename]').forEach(node => { node.hidden = false })
      })
    }
    await edit(root, 'zh-CN').click(); const input = field(root, 'zh-CN')
    await input.fill('A'.repeat(80)); await input.press('Enter')
    expect(await root.locator('.plan-name-row').evaluate(node => node.scrollWidth > node.clientWidth + 1)).toBe(false)
  } finally { await old.close() }
})
