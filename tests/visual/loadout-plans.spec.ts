import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { fixtureElectron as _electron } from '../helpers/fixture-electron'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { t } from '../../src/lib/i18n/keyed/messages'
import type { FitInput } from '../../src/lib/engine/types'
import { PLAN_BENEFIT_FLOAT_KEY } from '../../src/lib/loadouts/benefit-float'
import { planSessionKey } from '../../src/lib/loadouts/session'
import { cleanupActiveOwnedElectron, runOwnedElectron } from '../helpers/owned-electron'

test.afterEach(cleanupActiveOwnedElectron)

// #244: existing lifecycle cases edit through the explicit local transaction,
// rather than relying on the removed permanently bound name field.
async function renamePlan(root: Locator, locale: Language, value: string) {
  await root.getByRole('button', { name: t(locale, 'loadouts.editName'), exact: true }).click()
  const input = root.getByRole('textbox', { name: t(locale, 'loadouts.name'), exact: true })
  await expect(input).toBeFocused()
  expect(await input.evaluate(node => {
    const input = node as HTMLInputElement
    return [input.selectionStart, input.selectionEnd, input.value.length]
  })).toEqual([0, (await input.inputValue()).length, (await input.inputValue()).length])
  await input.fill(value); await input.press('Enter')
  await expect(root.locator('.plan-name-row h2')).toHaveText(value.trim())
  await expect(root.getByRole('button', { name: t(locale, 'loadouts.editName'), exact: true })).toBeFocused()
}

async function openPlanManager(page: Page) {
  await page.locator('#implant-config').click()
  await page.locator('#plan-picker .loadout-manage').click()
}

// Isolated synthetic UI states. These fixtures are not engine output or native
// Electron acceptance; the separate real-Host integration uses actual stdio.
async function prepare(page: Page, locale: Language, theme: string, targetUrl = '/#library', reload = false) {
  await page.addInitScript(({ locale, theme }) => {
    localStorage.clear(); localStorage.setItem('fitlab-language', locale); localStorage.setItem('fitlab.theme', theme)
  }, { locale, theme })
  await page.goto(targetUrl)
  // An already-loaded Electron page may navigate only its hash. Reload that
  // isolated fixture so the init script runs before locale/theme modules load.
  if (reload) await page.reload()
  if (theme === 'light') await expect(page.locator('html')).toHaveClass(/\blight\b/)
  else await expect(page.locator('html')).not.toHaveClass(/\blight\b/)
  await page.locator('.library-row').first().click()
  await page.evaluate(async () => {
    const storePath = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ storePath)
    const state = window as unknown as { failLoadout: boolean; loadoutSearches: number; loadoutEvaluations: number }
    state.failLoadout = false; state.loadoutSearches = 0; state.loadoutEvaluations = 0
    const names = { en: 'Synthetic implant', zh: '合成植入体', ja: '合成インプラント', de: 'Synthetisches Implantat', fr: 'Implant synthétique', ru: 'Синтетический имплантат' }
    const item = (typeId: number) => ({ typeId, name: 'Synthetic item', englishName: 'Synthetic item', names,
      groupId: 300, path: ['Category 20'] })
    workbench.catalogClient = {
      source: 'engine',
      search: async () => { state.loadoutSearches++; return { source: 'engine', items: [item(19540), item(9950), item(42)] } },
      type: async (id: number) => ({ status: 'available', value: item(id) }),
      loadout: async (id: number) => ({ status: 'available', value: { kind: id === 9950 ? 'booster' : 'implant', slot: 1 } }),
      requirements: async () => ({ status: 'available', value: [] }),
      rack: async () => ({ status: 'unavailable', reason: 'synthetic' }), charges: async () => ({ status: 'available', value: [] }),
    }
    workbench.engineClient = { evaluateFit: async () => {
      state.loadoutEvaluations++
      if (state.failLoadout) throw new Error('private path token stderr')
      return { schemaVersion: 'fit-eval-v1', items: {}, stats: { 'hp.shield': 123 }, issues: [] }
    } }
  })
  await openPlanManager(page)
}
// Kind navigation is now explicit; retain all existing install/lifecycle assertions.
async function browserFixture(root: Locator, typeId: number) {
  await root.locator('.plan-browser-tabs button').nth(typeId === 9950 ? 1 : 0).click()
  return root.locator(`[data-type-id="${typeId}"]`)
}
async function noOverflow(page: Page) {
  expect(await page.locator('.loadout-dialog').evaluate(root => [root, ...root.querySelectorAll<HTMLElement>('button,input,label,p,small')]
    .filter(e => e.getBoundingClientRect().width > 0).filter(e => e.scrollWidth > e.clientWidth || e.getBoundingClientRect().left < 0 || e.getBoundingClientRect().right > innerWidth)
    .map(e => e.getAttribute('aria-label') || e.tagName))).toEqual([])
}
for (const locale of Object.keys(languages) as Language[]) for (const theme of ['dark', 'light']) {
  test(`quiet synthetic loadout plan ${locale}/${theme}: edit, library, apply, undo and safe failure`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    await prepare(page, locale, theme)
    const dialog = page.locator('.loadout-dialog'), editor = dialog.locator('.plan-editor')
    await (await browserFixture(dialog, 19540)).click()
    await (await browserFixture(dialog, 9950)).click()
    await expect(editor.locator('[data-installed-type]')).toHaveCount(2)
    await (await browserFixture(dialog, 42)).click()
    await expect(editor.locator('[data-installed-type="19540"]')).toHaveCount(0)
    await expect(editor.locator('[data-installed-type="9950"]')).toHaveCount(1)
    await editor.getByRole('button', { name: t(locale, 'loadouts.remove', { typeId: 42 }), exact: true }).click()
    await (await browserFixture(dialog, 19540)).press('Enter')
    await renamePlan(editor, locale, 'Opaque <b>{count} $&</b>')
    await editor.getByRole('button', { name: t(locale, 'characters.save'), exact: true }).click()
    await expect(editor).toContainText(t(locale, 'loadouts.saved'))
    await noOverflow(page)
    const output = resolve('test-results', 'host-catalog-localization')
    mkdirSync(output, { recursive: true })
    await page.screenshot({ path: resolve(output, `loadout-${locale}-${theme}-saved.png`) })
    const before = await page.evaluate(() => {
      const s = window as unknown as { loadoutSearches: number; loadoutEvaluations: number }
      return [s.loadoutSearches, s.loadoutEvaluations]
    })
    const alternate = locale === 'en' ? 'fr' : 'en'
    await page.evaluate(async locale => { const path = '/src/lib/settings/language.svelte.ts'; (await import(/* @vite-ignore */ path)).language.set(locale) }, alternate)
    await expect(editor.getByRole('button', { name: t(alternate, 'loadouts.apply'), exact: true })).toBeVisible()
    expect(await page.evaluate(() => {
      const s = window as unknown as { loadoutSearches: number; loadoutEvaluations: number }; return [s.loadoutSearches, s.loadoutEvaluations]
    })).toEqual(before)
    await page.evaluate(async locale => { const path = '/src/lib/settings/language.svelte.ts'; (await import(/* @vite-ignore */ path)).language.set(locale) }, locale)
    await editor.getByRole('button', { name: t(locale, 'loadouts.apply'), exact: true }).click()
    await expect(dialog).not.toBeVisible()
    await expect(page.locator('#implant-config')).toBeFocused()
    const snapshot = () => page.evaluate(async () => { const path = '/src/lib/workbench/store.svelte.ts'; return (await import(/* @vite-ignore */ path)).workbench.input })
    expect(await snapshot()).toMatchObject({ implants: [19540], boosters: [9950] })
    await page.locator('#undo').click(); expect(await snapshot()).toMatchObject({ implants: [], boosters: [] })
    await page.locator('#redo').click(); expect(await snapshot()).toMatchObject({ implants: [19540], boosters: [9950] })
    await openPlanManager(page)
    await editor.getByRole('button', { name: t(locale, 'loadouts.clear'), exact: true }).click()
    await page.evaluate(() => { (window as unknown as { failLoadout: boolean }).failLoadout = true })
    await editor.getByRole('button', { name: t(locale, 'loadouts.apply'), exact: true }).click()
    await expect(editor.locator('.plan-action-status')).toContainText(t(locale, 'fitting.queryFailed'))
    await expect(editor).not.toContainText(/private|path|token|stderr/)
    await expect(editor.locator('[data-installed-type]')).toHaveCount(0)
    expect(await snapshot()).toMatchObject({ implants: [19540], boosters: [9950] })
    await noOverflow(page)
    await page.screenshot({ path: resolve(output, `loadout-${locale}-${theme}-failure.png`) })
    await dialog.locator('.plan-list button').click()
    await page.locator('.plan-confirm').getByRole('button', { name: t(locale, 'workbenchTitle.cancel'), exact: true }).click()
    await expect(editor.locator('[data-installed-type]')).toHaveCount(0)
    await dialog.locator('.plan-list button').click()
    await page.locator('.plan-confirm').getByRole('button', { name: t(locale, 'characters.confirm'), exact: true }).click()
    await expect(editor.locator('[data-installed-type]')).toHaveCount(2)
    await editor.getByRole('button', { name: t(locale, 'loadouts.delete'), exact: true }).click()
    await page.locator('.plan-confirm').getByRole('button', { name: t(locale, 'characters.confirm'), exact: true }).click()
    await expect(dialog.locator('.plan-list button')).toHaveCount(0)
    expect(await snapshot()).toMatchObject({ implants: [19540], boosters: [9950] })
    await page.keyboard.press('Escape')
    await expect(page.locator('#implant-config')).toBeFocused()
  })
}

test('quiet loadout draft navigation retains on cancel and discards only on confirmation', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await prepare(page, 'en', 'dark')
  const dialog = page.locator('.loadout-dialog')
  await (await browserFixture(dialog, 19540)).click()
  await page.keyboard.press('Escape')
  await page.locator('#fit-library').click()
  await expect(page.locator('.plan-confirm[open]')).toHaveCount(1)
  await expect(page.locator('.plan-confirm[open]')).toBeVisible()
  await page.locator('.plan-confirm[open]').getByRole('button', { name: t('en', 'workbenchTitle.cancel'), exact: true }).click()
  await expect(page.locator('#editor-page')).toBeVisible()
  await openPlanManager(page)
  await expect(dialog.locator('[data-installed-type="19540"]')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await page.locator('#fit-library').click()
  await page.locator('.plan-confirm[open]').getByRole('button', { name: t('en', 'characters.confirm'), exact: true }).click()
  await expect(page).toHaveURL(/#library$/)
  // The same draft guard must remain usable after the Characters plan tab hides.
  await page.locator('a[href="#characters"]').click()
  await page.locator('#plans-tab').click()
  await (await browserFixture(page.locator('#plans-panel'), 9950)).click()
  await page.locator('#skills-tab').click()
  await page.locator('header a[href="#library"]').click()
  await expect(page.locator('.plan-confirm[open]')).toBeVisible()
  await page.locator('.plan-confirm[open]').getByRole('button', { name: t('en', 'workbenchTitle.cancel'), exact: true }).click()
  await expect(page).toHaveURL(/#characters$/)
  await page.locator('#plans-tab').click()
  await expect(page.locator('#plans-panel [data-installed-type="9950"]')).toHaveCount(1)
  await page.locator('#skills-tab').click()
  await page.locator('header a[href="#library"]').click()
  await page.locator('.plan-confirm[open]').getByRole('button', { name: t('en', 'characters.confirm'), exact: true }).click()
  await expect(page).toHaveURL(/#library$/)
})

test('quiet loadout immutable imports cannot be projected into basic plans or overwritten', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await prepare(page, 'en', 'dark')
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    workbench.fitting.share = { format: 'EVF4', name: 'Immutable with effects', hullTypeId: 587 }
  })
  const dialog = page.locator('.loadout-dialog')
  await (await browserFixture(dialog, 19540)).click()
  await expect(dialog.getByRole('button', { name: t('en', 'loadouts.useCurrent'), exact: true })).toBeDisabled()
  await expect(dialog.getByRole('button', { name: t('en', 'loadouts.apply'), exact: true })).toBeDisabled()
  await expect(dialog.locator('.plan-editor')).toContainText(t('en', 'fitting.importImmutable'))
})

test('quiet loadout draft survives deleting a personal fit and programmatic route unmount', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await page.addInitScript(() => {
    type FixtureFit = { id: string; name: string; notes: string; tags: string[]; characterName: string; request: FitInput }
    let fits: FixtureFit[] = [], selectedId: string | null = null
    const reply = () => ({ ok: true as const, library: { version: 1 as const, fits, selectedId } })
    Object.assign(window, { fitlabPersonalFits: {
      list: async () => reply(),
      save: async (fit: FixtureFit) => { fits = [structuredClone(fit)]; selectedId = fit.id; return reply() },
      delete: async (id: string) => { fits = fits.filter(fit => fit.id !== id); selectedId = null; return reply() },
      select: async (id: string) => { selectedId = id; return reply() },
    } })
  })
  await prepare(page, 'en', 'dark')
  // Synthetic persistence fixture only; not actual Host evidence.
  expect(await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    return (await import(/* @vite-ignore */ path)).workbench.savePersonal(true)
  })).toBe(true)
  const dialog = page.locator('.loadout-dialog')
  await (await browserFixture(dialog, 19540)).click()
  await renamePlan(dialog, 'en', 'Independent unsaved plan')
  const libraryBefore = await page.evaluate(() => localStorage.getItem('newfitlab.gui.loadouts.v1'))
  await page.keyboard.press('Escape')
  await page.locator('#delete-personal-fit').click()
  await page.getByRole('dialog', { name: t('en', 'personal.delete'), exact: true })
    .getByRole('button', { name: t('en', 'personal.delete'), exact: true }).click()
  await expect(page).toHaveURL(/#library$/)
  await expect(dialog).toHaveCount(0)
  expect(await page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))).toBe(true)
  await page.locator('.library-row').first().click()
  await openPlanManager(page)
  await expect(dialog.locator('.plan-name-row h2')).toHaveText('Independent unsaved plan')
  await expect(dialog.locator('[data-installed-type="19540"]')).toHaveCount(1)
  expect(await page.evaluate(() => localStorage.getItem('newfitlab.gui.loadouts.v1'))).toBe(libraryBefore)
})

test('quiet loadout clean selections refresh cross-editor changes and deletion', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await prepare(page, 'en', 'dark')
  const libraryLink = page.getByRole('link', { name: t('en', 'shell.library'), exact: true })
  await page.keyboard.press('Escape')
  await page.locator('header a[href="#characters"]').click()
  await page.locator('#plans-tab').click()
  const characters = page.locator('#plans-panel'), editor = characters.locator('.plan-editor')
  await (await browserFixture(characters, 19540)).click()
  await renamePlan(editor, 'en', 'Shared plan')
  await editor.getByRole('button', { name: t('en', 'characters.save'), exact: true }).click()
  await libraryLink.click()
  await expect(page).toHaveURL(/#fitting$/)
  await page.locator('#fit-library').click()
  await page.locator('.library-row').first().click()
  await openPlanManager(page)
  const dialog = page.locator('.loadout-dialog')
  await dialog.locator('.plan-list button').click()
  await (await browserFixture(dialog, 9950)).click()
  await renamePlan(dialog, 'en', 'Updated in fitting')
  await dialog.getByRole('button', { name: t('en', 'characters.save'), exact: true }).click()
  await page.keyboard.press('Escape')
  await page.locator('header a[href="#characters"]').click()
  await expect(editor.locator('.plan-name-row h2')).toHaveText('Updated in fitting')
  await expect(editor.locator('[data-installed-type]')).toHaveCount(2)
  await renamePlan(editor, 'en', 'Renamed in Characters')
  await editor.getByRole('button', { name: t('en', 'characters.save'), exact: true }).click()
  await libraryLink.click()
  await expect(page).toHaveURL(/#fitting$/)
  await page.locator('#fit-library').click()
  await page.locator('.library-row').first().click()
  await openPlanManager(page)
  await expect(dialog.locator('.plan-name-row h2')).toHaveText('Renamed in Characters')
  await expect(dialog.locator('[data-installed-type]')).toHaveCount(2)
  await dialog.getByRole('button', { name: t('en', 'loadouts.delete'), exact: true }).click()
  await page.locator('.plan-confirm[open]').getByRole('button', { name: t('en', 'characters.confirm'), exact: true }).click()
  await page.keyboard.press('Escape')
  await page.locator('header a[href="#characters"]').click()
  await expect(editor.getByRole('textbox')).toHaveCount(0)
  await expect(editor.locator('.plan-name-row')).toHaveCount(0)
  await expect(characters.locator('.plan-list button')).toHaveCount(0)
})

test('quiet loadout dirty remount keeps its original revision and rejects a newer library', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await prepare(page, 'en', 'dark')
  const dialog = page.locator('.loadout-dialog')
  await (await browserFixture(dialog, 19540)).click()
  await dialog.getByRole('button', { name: t('en', 'characters.save'), exact: true }).click()
  await renamePlan(dialog, 'en', 'Independent unsaved edit')
  await page.keyboard.press('Escape')
  await page.evaluate(() => { location.hash = '#library' })
  await expect(dialog).toHaveCount(0)
  const newer = await page.evaluate(() => {
    const key = 'newfitlab.gui.loadouts.v1', library = JSON.parse(localStorage.getItem(key)!)
    library.revision++
    library.plans[0].name = 'Newer independent editor'
    library.plans[0].items = [{ typeId: 9950, kind: 'booster', slot: 1 }]
    const bytes = JSON.stringify(library); localStorage.setItem(key, bytes); return bytes
  })
  await page.locator('.library-row').first().click()
  await openPlanManager(page)
  await expect(dialog.locator('.plan-name-row h2')).toHaveText('Independent unsaved edit')
  await dialog.getByRole('button', { name: t('en', 'characters.save'), exact: true }).click()
  await expect(dialog.locator('.plan-editor .plan-action-status')).toHaveText(t('en', 'loadouts.conflict'))
  expect(await page.evaluate(() => localStorage.getItem('newfitlab.gui.loadouts.v1'))).toBe(newer)
  await expect(dialog.locator('[data-installed-type="19540"]')).toHaveCount(1)
})

// #155: active loadout-manager.js:122-143 (not dormant implant-editor.js).
// Rollback changes the editor only; app.js:598 applies a separate cloned fit.
async function planSideEffects(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const state = window as unknown as { loadoutEvaluations: number; planWrites: string[] }
    return JSON.parse(JSON.stringify({ input: workbench.input, past: workbench.past, future: workbench.future,
      evaluations: state.loadoutEvaluations, writes: state.planWrites, storage: { ...localStorage } }))
  })
}
async function trackPlanWrites(page: Page) {
  await page.evaluate(() => {
    const state = window as unknown as { planWrites: string[] }; state.planWrites = []
    const set = Storage.prototype.setItem
    Storage.prototype.setItem = function(key: string, value: string) { state.planWrites.push(key); set.call(this, key, value) }
  })
}

test('quiet plan rollback restores saved content only after confirmation without fitting or persistence effects', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  const pageErrors: string[] = []; page.on('pageerror', error => pageErrors.push(error.message))
  await prepare(page, 'en', 'dark')
  const dialog = page.locator('.loadout-dialog'), editor = dialog.locator('.plan-editor')
  const name = editor.locator('.plan-name-row h2')
  const rename = editor.getByRole('button', { name: t('en', 'loadouts.editName'), exact: true })
  await (await browserFixture(dialog, 19540)).click()
  await renamePlan(editor, 'en', 'Saved library plan')
  await editor.getByRole('button', { name: t('en', 'characters.save'), exact: true }).click()
  await (await browserFixture(dialog, 9950)).click()
  await renamePlan(editor, 'en', 'Unsaved item and name edits')
  await trackPlanWrites(page)
  const before = await planSideEffects(page)
  const more = editor.getByRole('button', { name: t('en', 'loadouts.moreActions'), exact: true })
  await expect(more).toBeVisible()
  await more.click()
  const menu = dialog.getByRole('menu', { name: t('en', 'loadouts.moreActions'), exact: true })
  await expect(menu.getByRole('menuitem', { name: t('en', 'loadouts.saveAsNew'), exact: true })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(menu.getByRole('menuitem', { name: t('en', 'loadouts.restoreSaved'), exact: true })).toBeFocused()
  await expect(more).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('Escape')
  await expect(menu).not.toBeVisible(); await expect(more).toBeFocused()
  await more.click()
  await editor.locator('.plan-name-heading').click()
  const nameInput = editor.getByRole('textbox', { name: t('en', 'loadouts.name'), exact: true })
  await expect(menu).not.toBeVisible(); await expect(nameInput).toBeFocused()
  await nameInput.press('Escape')
  await more.click(); await page.keyboard.press('Shift+Tab')
  await expect(more).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu).not.toBeVisible(); await expect(more).toBeFocused()
  await more.click()
  await menu.getByRole('menuitem', { name: t('en', 'loadouts.restoreSaved'), exact: true }).click()
  const confirmation = page.locator('.plan-confirm[open]')
  await expect(confirmation).toBeVisible()
  await confirmation.getByRole('button', { name: t('en', 'workbenchTitle.cancel'), exact: true }).click()
  await expect(name).toHaveText('Unsaved item and name edits')
  await expect(editor.locator('[data-installed-type]')).toHaveCount(2)
  await expect(more).toBeFocused()
  expect(await planSideEffects(page)).toEqual(before)
  await more.click()
  await menu.getByRole('menuitem', { name: t('en', 'loadouts.restoreSaved'), exact: true }).click()
  await confirmation.getByRole('button', { name: t('en', 'characters.confirm'), exact: true }).click()
  await expect(name).toHaveText('Saved library plan')
  await expect(editor.locator('[data-installed-type="19540"]')).toHaveCount(1)
  await expect(editor.locator('[data-installed-type="9950"]')).toHaveCount(0)
  await expect(more).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: t('en', 'loadouts.restoreSaved'), exact: true })).toHaveCount(0)
  await expect(rename).toBeFocused()
  expect(await planSideEffects(page)).toEqual(before)
  // The restored editor is a clone, not the library member itself.
  await renamePlan(editor, 'en', 'Another local edit')
  expect((await planSideEffects(page)).storage).toEqual(before.storage)
  expect(pageErrors).toEqual([])
  writeFileSync(info.outputPath('rollback-causality.json'), JSON.stringify({ synthetic: true, native: false, before,
    after: await planSideEffects(page), pageErrors }, null, 2))
})

test('quiet plan rollback discards an applied unsaved Characters draft without discarding the fitting snapshot', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  const pageErrors: string[] = []; page.on('pageerror', error => pageErrors.push(error.message))
  await prepare(page, 'en', 'dark')
  await page.keyboard.press('Escape')
  await page.locator('header a[href="#characters"]').click(); await page.locator('#plans-tab').click()
  const plans = page.locator('#plans-panel'), editor = plans.locator('.plan-editor')
  await (await browserFixture(plans, 19540)).click()
  await (await browserFixture(plans, 9950)).click()
  await renamePlan(editor, 'en', 'Never saved, explicitly applied')
  const beforeApply = await planSideEffects(page)
  await editor.getByRole('button', { name: t('en', 'loadouts.apply'), exact: true }).click()
  await expect(page).toHaveURL(/#fitting$/)
  const applied = await planSideEffects(page)
  expect(applied.input).toMatchObject({ implants: [19540], boosters: [9950] })
  expect(applied.past.length).toBe(beforeApply.past.length + 1)
  expect(applied.storage['newfitlab.gui.loadouts.v1']).toBeUndefined()
  // Programmatic return preserves the same Characters draft without asking to
  // throw it away merely because the fitting page was visited after Apply.
  await page.evaluate(() => { location.hash = '#characters' })
  await expect(editor.locator('.plan-name-row h2')).toHaveText('Never saved, explicitly applied')
  await trackPlanWrites(page)
  const before = await planSideEffects(page)
  const more = editor.getByRole('button', { name: t('en', 'loadouts.moreActions'), exact: true })
  await expect(more).toBeVisible(); await more.click()
  const action = plans.getByRole('menuitem', { name: t('en', 'loadouts.discardUnsaved'), exact: true })
  await action.click()
  const confirmation = page.locator('.plan-confirm[open]')
  await expect(confirmation).toBeVisible(); await page.keyboard.press('Escape')
  await expect(editor.locator('[data-installed-type]')).toHaveCount(2)
  expect(await planSideEffects(page)).toEqual(before)
  await more.click(); await action.click()
  await confirmation.getByRole('button', { name: t('en', 'characters.confirm'), exact: true }).click()
  await expect(editor.getByRole('textbox')).toHaveCount(0)
  await expect(editor.locator('.plan-name-row')).toHaveCount(0)
  expect(await planSideEffects(page)).toEqual(before)
  await page.evaluate(() => { location.hash = '#fitting' })
  await page.locator('#undo').click()
  expect((await planSideEffects(page)).input).toMatchObject({ implants: [], boosters: [] })
  await page.locator('#redo').click()
  expect((await planSideEffects(page)).input).toMatchObject({ implants: [19540], boosters: [9950] })
  expect(pageErrors).toEqual([])
  writeFileSync(info.outputPath('unsaved-apply-discard-causality.json'), JSON.stringify({ synthetic: true, native: false,
    beforeApply, applied, beforeDiscard: before, afterUndoRedo: await planSideEffects(page), pageErrors }, null, 2))
})

for (const change of ['updated', 'deleted', 'corrupt', 'unavailable'] as const) {
  test(`quiet plan rollback reads ${change} library without resurrecting or overwriting it`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const pageErrors: string[] = []; page.on('pageerror', error => pageErrors.push(error.message))
    await prepare(page, 'en', 'dark')
    const dialog = page.locator('.loadout-dialog'), editor = dialog.locator('.plan-editor')
    const name = editor.locator('.plan-name-row h2')
    await (await browserFixture(dialog, 19540)).click(); await renamePlan(editor, 'en', 'Saved original')
    await editor.getByRole('button', { name: t('en', 'characters.save'), exact: true }).click()
    await renamePlan(editor, 'en', 'Independent unsaved edit')
    await page.evaluate(async change => {
      const key = 'newfitlab.gui.loadouts.v1'
      if (change === 'unavailable') {
        const get = Storage.prototype.getItem
        Storage.prototype.getItem = function(k: string) { if (k === key) throw new Error('Synthetic denied read'); return get.call(this, k) }
      } else if (change === 'corrupt') localStorage.setItem(key, '{synthetic-corrupt')
      else {
        const path = '/src/lib/loadouts/model.ts'
        const { readPlans, writePlans } = await import(/* @vite-ignore */ path) as typeof import('../../src/lib/loadouts/model')
        const library = readPlans(localStorage)
        if (library.status !== 'ok') throw new Error('Synthetic saved plan is unavailable')
        const original = library.data.plans[0]!
        const updated = change === 'deleted' ? [] : [{
          ...original, name: 'Saved by another editor', items: [{ typeId: 9950, kind: 'booster' as const, slot: 1 }],
        }]
        if (!writePlans(localStorage, library.data, updated).ok) throw new Error('Synthetic library change was not saved')
      }
    }, change)
    await trackPlanWrites(page)
    const before = await planSideEffects(page)
    await editor.getByRole('button', { name: t('en', 'loadouts.moreActions'), exact: true }).click()
    await dialog.getByRole('menuitem', { name: t('en', 'loadouts.restoreSaved'), exact: true }).click()
    await page.locator('.plan-confirm[open]').getByRole('button', { name: t('en', 'characters.confirm'), exact: true }).click()
    if (change === 'updated') {
      await expect(name).toHaveText('Saved by another editor')
      await expect(editor.locator('[data-installed-type="9950"]')).toHaveCount(1)
      await expect(editor.locator('[data-installed-type="19540"]')).toHaveCount(0)
    } else if (change === 'deleted') await expect(name).toHaveCount(0)
    else {
      await expect(name).toHaveText('Independent unsaved edit')
      await expect(editor.locator('[data-installed-type="19540"]')).toHaveCount(1)
      await expect(dialog.getByRole('alert')).toContainText(t('en', change === 'corrupt' ? 'loadouts.libraryCorrupt' : 'loadouts.libraryUnavailable'))
    }
    expect(await planSideEffects(page)).toEqual(before)
    expect(pageErrors).toEqual([])
    writeFileSync(info.outputPath('library-rollback-causality.json'), JSON.stringify({ synthetic: true, native: false, change,
      before, after: await planSideEffects(page), pageErrors }, null, 2))
  })
}

test('quiet plan rollback confirmation cannot discard a subsequently changed draft', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await prepare(page, 'en', 'dark')
  const dialog = page.locator('.loadout-dialog'), editor = dialog.locator('.plan-editor')
  await (await browserFixture(dialog, 19540)).click()
  await trackPlanWrites(page)
  const before = await planSideEffects(page)
  await editor.getByRole('button', { name: t('en', 'loadouts.moreActions'), exact: true }).click()
  await dialog.getByRole('menuitem', { name: t('en', 'loadouts.discardUnsaved'), exact: true }).click()
  await expect(page.locator('.plan-confirm[open]')).toBeVisible()
  await page.evaluate(async () => {
    const path = '/src/lib/loadouts/draft.svelte.ts'
    const { loadoutDrafts } = await import(/* @vite-ignore */ path)
    loadoutDrafts.fitting.plan.name = 'Changed after confirmation opened'
  })
  await page.locator('.plan-confirm[open]').getByRole('button', { name: t('en', 'characters.confirm'), exact: true }).click()
  await expect(editor.locator('.plan-name-row h2')).toHaveText('Changed after confirmation opened')
  await expect(editor.locator('[data-installed-type="19540"]')).toHaveCount(1)
  const cacheKey = planSessionKey('fitting')
  const draft = await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)!), cacheKey)
  expect(draft).toMatchObject({ owner: 'fitting', plan: { name: 'Changed after confirmation opened', items: [{ typeId: 19540 }] } })
  expect(await planSideEffects(page)).toEqual({ ...before, writes: [...before.writes, cacheKey] })
})

test('quiet old active rollback callback and menu computed styles match the bounded new action', async ({ page, context }, info) => {
  test.skip(info.project.name !== 'new' || process.env.FITLAB_COMPARE_OLD_PLANS !== '1', 'Explicit read-only old public source comparison')
  const source = readFileSync('D:/AI/GPT6/EVE-FitLab/loadout-manager.js', 'utf8')
  const sourceHash = createHash('sha256').update(source).digest('hex')
  expect(sourceHash).toBe('f5c6f7dd32238bf6b475402fc299c3490873e80bc53bd881c35fd01eacbc81e2')
  const menuSource = source.slice(source.indexOf(' function openPlanActions(){'), source.indexOf(' function rename(){'))
  const confirmSource = source.match(/^ function confirm\(text\).*$/m)![0]
  const css = readFileSync('D:/AI/GPT6/EVE-FitLab/style.css', 'utf8')
  await prepare(page, 'zh-CN', 'dark')
  const dialog = page.locator('.loadout-dialog'), editor = dialog.locator('.plan-editor')
  await (await browserFixture(dialog, 19540)).click()
  await renamePlan(editor, 'zh-CN', 'Saved fixture')
  await editor.getByRole('button', { name: t('zh-CN', 'characters.save'), exact: true }).click()
  await (await browserFixture(dialog, 9950)).click()
  await renamePlan(editor, 'zh-CN', 'Dirty fixture')
  await editor.getByRole('button', { name: t('zh-CN', 'loadouts.moreActions'), exact: true }).click()
  const newMenu = dialog.getByRole('menu', { name: t('zh-CN', 'loadouts.moreActions'), exact: true })
  const style = (node: Element) => {
    const menu = getComputedStyle(node), item = getComputedStyle(node.querySelector('button')!)
    return { width: menu.width, padding: menu.padding, fontFamily: menu.fontFamily, fontSize: menu.fontSize,
      lineHeight: menu.lineHeight, color: menu.color, background: menu.backgroundColor, border: menu.border,
      shadow: menu.boxShadow, item: { padding: item.padding, fontSize: item.fontSize, lineHeight: item.lineHeight,
        whiteSpace: item.whiteSpace, overflowWrap: item.overflowWrap, textAlign: item.textAlign } }
  }
  const currentStyle = await newMenu.evaluate(style)
  const old = await context.newPage()
  try {
    // Execute ONLY the exact active menu/confirmation callbacks on isolated,
    // synthetic records. draw is an observation stub, not the old app/runtime.
    // No old storage/service/account or calculation workflow is loaded.
    await old.route('**/*', route => route.abort())
    await old.setContent('<button data-more>更多 ···</button>')
    // Keep the exact CSS, including its external font declaration. Network is
    // denied for this fixture; inserting the style directly does not mistake
    // the blocked remote @import event for a local stylesheet failure.
    await old.evaluate(css => { const style = document.createElement('style'); style.textContent = css; document.head.append(style) }, css)
    await old.evaluate(({ menuSource, confirmSource }) => {
      const init = new Function('state', `
        let draft=structuredClone(state.draft),plans=[structuredClone(state.saved)],dirty=true,busy=false;
        const $=s=>document.querySelector(s),esc=s=>s,message=s=>state.messages.push(s);
        const draw=()=>{state.output={draft:structuredClone(draft),dirty}};
        ${confirmSource}\n${menuSource}\nreturn openPlanActions;
      `)
      const saved = { id: 'synthetic', name: 'Saved fixture', implants: [{ typeId: 19540, slot: 1 }], boosters: [] }
      const state = { saved, draft: { ...structuredClone(saved), name: 'Dirty fixture', boosters: [{ typeId: 9950, slot: 1 }] },
        messages: [] as string[], output: null }
      const fixture = window as unknown as { oldPlanState: typeof state; openOldActions: () => void }
      fixture.oldPlanState = state; fixture.openOldActions = init(state); fixture.openOldActions()
    }, { menuSource, confirmSource })
    const oldMenu = old.locator('.plan-actions-menu')
    await oldMenu.getByRole('menuitem', { name: '恢复已保存版本', exact: true }).focus()
    const oldStyle = await oldMenu.evaluate(style)
    expect(currentStyle).toEqual(oldStyle)
    await oldMenu.getByRole('menuitem', { name: '恢复已保存版本', exact: true }).click()
    await old.getByRole('button', { name: '取消', exact: true }).click()
    expect(await old.evaluate(() => (window as unknown as { oldPlanState: { output: unknown } }).oldPlanState.output)).toBeNull()
    await old.evaluate(() => (window as unknown as { openOldActions: () => void }).openOldActions())
    await oldMenu.getByRole('menuitem', { name: '恢复已保存版本', exact: true }).click()
    await old.getByRole('button', { name: '确定', exact: true }).click()
    // The exact old confirm resolves on the asynchronous dialog close event.
    await expect.poll(() => old.evaluate(() => (window as unknown as { oldPlanState: { output: unknown } }).oldPlanState.output)).not.toBeNull()
    const oldAfter = await old.evaluate(() => (window as unknown as { oldPlanState: {
      output: { draft: { name: string; implants: { typeId: number }[]; boosters: { typeId: number }[] }; dirty: boolean }
    } }).oldPlanState.output)
    expect(oldAfter).toMatchObject({ draft: { name: 'Saved fixture', implants: [{ typeId: 19540 }], boosters: [] }, dirty: false })
    await newMenu.getByRole('menuitem', { name: t('zh-CN', 'loadouts.restoreSaved'), exact: true }).click()
    await page.locator('.plan-confirm[open]').getByRole('button', { name: t('zh-CN', 'characters.confirm'), exact: true }).click()
    await expect(editor.locator('.plan-name-row h2')).toHaveText(oldAfter.draft.name)
    await expect(editor.locator('[data-installed-type="19540"]')).toHaveCount(oldAfter.draft.implants.length)
    await expect(editor.locator('[data-installed-type="9950"]')).toHaveCount(oldAfter.draft.boosters.length)
    writeFileSync(info.outputPath('old-active-menu-comparison.json'), JSON.stringify({ sourceHash,
      cssHash: createHash('sha256').update(css).digest('hex'), oldStyle, currentStyle, oldAfter,
      scope: 'Exact old active menu/confirmation callbacks with observation-only draw stub; not full old application/native/Host acceptance' }, null, 2))
  } finally { await old.close() }
})

async function closeFixture(page: Page) {
  await page.addInitScript(() => {
    let requested: (value: { id: string; kind: 'close' }) => void, cancelled: (id: string) => void
    Object.assign(window, {
      fitlabDraftClose: {
        subscribe: (request: typeof requested, cancel: typeof cancelled) => { requested = request; cancelled = cancel; return () => {} },
        ready: () => {},
        reply: (id: string, approved: boolean) => Object.assign(window, { closeReply: { id, approved } }),
      },
      requestSyntheticClose: (id: string) => requested({ id, kind: 'close' }),
      cancelSyntheticClose: (id: string) => cancelled(id),
    })
  })
  await prepare(page, 'en', 'dark')
  await (await browserFixture(page.locator('.loadout-dialog'), 19540)).click()
  await renamePlan(page.locator('.loadout-dialog'), 'en', 'Independent close draft')
  await page.locator('.loadout-dialog').getByRole('button', { name: t('en', 'loadouts.apply'), exact: true }).click()
  await expect(page.locator('.loadout-dialog')).not.toBeVisible()
}
const requestClose = (page: Page, id: string) => page.evaluate(id => {
  (window as unknown as { requestSyntheticClose(id: string): void }).requestSyntheticClose(id)
}, id)
const closeReply = (page: Page) => page.evaluate(() => (window as unknown as { closeReply?: { id: string; approved: boolean } }).closeReply)
const unloadBlocked = (page: Page) => page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))

test('quiet loadout native-consent bridge saves only explicitly and retains drafts on cancel or save failure', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await closeFixture(page)
  await requestClose(page, 'cancel')
  const consent = page.locator('#loadout-quit-dialog')
  await expect(consent).toBeVisible()
  await consent.locator('[data-loadout-quit-choice="cancel"]').click()
  await expect.poll(() => closeReply(page)).toEqual({ id: 'cancel', approved: false })
  expect(await unloadBlocked(page)).toBe(true)
  expect(await page.evaluate(() => localStorage.getItem('newfitlab.gui.loadouts.v1'))).toBeNull()
  await page.evaluate(() => {
    const original = Storage.prototype.setItem
    Object.assign(window, { restorePlanStorage: () => { Storage.prototype.setItem = original } })
    Storage.prototype.setItem = function(key, value) { if (key === 'newfitlab.gui.loadouts.v1') throw new Error('synthetic denied write'); original.call(this, key, value) }
  })
  await requestClose(page, 'save')
  await consent.locator('[data-loadout-quit-choice="save"]').click()
  await expect(consent.getByRole('alert')).toHaveText(t('en', 'loadouts.storageFailed'))
  expect(await closeReply(page)).toEqual({ id: 'cancel', approved: false })
  expect(await unloadBlocked(page)).toBe(true)
  await page.evaluate(() => (window as unknown as { restorePlanStorage(): void }).restorePlanStorage())
  await consent.locator('[data-loadout-quit-choice="save"]').click()
  await expect(page.locator('#draft-transition-dialog')).toBeVisible()
  await page.locator('[data-draft-choice="cancel"]').click()
  await expect.poll(() => closeReply(page)).toEqual({ id: 'save', approved: false })
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem('newfitlab.gui.loadouts.v1')))!).plans)
    .toMatchObject([{ name: 'Independent close draft', items: [{ typeId: 19540 }] }])
  await openPlanManager(page)
  await expect(page.locator('.loadout-dialog .plan-list button .plan-entry-name')).toHaveText('Independent close draft')
  await expect(page.locator('.loadout-dialog .plan-list button .plan-entry-counts'))
    .toHaveText(t('en', 'loadouts.itemCounts', { implants: 1, boosters: 0 }))
  await page.keyboard.press('Escape')
  await requestClose(page, 'finish')
  await page.locator('[data-draft-choice="discard"]').click()
  await expect.poll(() => closeReply(page)).toEqual({ id: 'finish', approved: true })
  expect(await unloadBlocked(page)).toBe(false)
})

test('quiet loadout native-consent discard is revoked by fitting cancel and independent unload veto', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await closeFixture(page)
  const consent = page.locator('#loadout-quit-dialog')
  await requestClose(page, 'first')
  await expect(consent).toBeVisible()
  await consent.locator('[data-loadout-quit-choice="discard"]').click()
  await page.locator('[data-draft-choice="cancel"]').click()
  await expect.poll(() => closeReply(page)).toEqual({ id: 'first', approved: false })
  expect(await unloadBlocked(page)).toBe(true)
  await requestClose(page, 'second')
  await consent.locator('[data-loadout-quit-choice="discard"]').click()
  await page.locator('[data-draft-choice="discard"]').click()
  await expect.poll(() => closeReply(page)).toEqual({ id: 'second', approved: true })
  expect(await unloadBlocked(page)).toBe(false)
  await page.evaluate(() => (window as unknown as { cancelSyntheticClose(id: string): void }).cancelSyntheticClose('second'))
  expect(await unloadBlocked(page)).toBe(true)
  expect(await page.evaluate(() => localStorage.getItem('newfitlab.gui.loadouts.v1'))).toBeNull()
  await page.evaluate(async () => { const path = '/src/lib/loadouts/draft.svelte.ts'; (await import(/* @vite-ignore */ path)).loadoutDrafts.fitting.busy = true })
  await requestClose(page, 'third')
  await expect(consent).toContainText('Independent close draft')
  await expect(consent.locator('[data-loadout-quit-choice="save"]')).toBeDisabled()
  await expect(consent.locator('[data-loadout-quit-choice="discard"]')).toBeDisabled()
  await page.evaluate(async () => { const path = '/src/lib/loadouts/draft.svelte.ts'; (await import(/* @vite-ignore */ path)).loadoutDrafts.fitting.busy = false })
  await consent.locator('[data-loadout-quit-choice="cancel"]').click()
  await expect.poll(() => closeReply(page)).toEqual({ id: 'third', approved: false })
})

test('real Electron loadout close consent cancels, explicitly saves the independent plan and exits normally', async ({ baseURL }, info) => {
  test.skip(info.project.name !== 'new')
  const directory = mkdtempSync(join(tmpdir(), 'newfitlab-loadout-native-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_ENGINE_DLL; delete env.FITLAB_MARKET_CONSENT
  env.FITLAB_DEV_URL = baseURL!; env.FITLAB_GUI_DATA_ROOT = directory
  env.FITLAB_ENGINE_EXECUTABLE = '__unavailable_loadout_close_synthetic_engine__'
  // This tests actual preload/native consent with isolated synthetic catalog /
  // evaluation state, not real Host values. The separate Host gate remains required.
  await runOwnedElectron(() => _electron.launch({ args: ['.'], env }), async (app, root) => {
    const page = await app.firstWindow()
    await page.waitForURL(url => url.origin === new URL(baseURL!).origin)
    await prepare(page, 'en', 'dark', new URL('/#library', baseURL).href, true)
    const editor = page.locator('.loadout-dialog')
    await editor.getByRole('button', { name: t('en', 'loadouts.new'), exact: true }).click()
    const beforeNavigation = await planSideEffects(page)
    const draftBeforeNavigation = await page.evaluate(async () => { const path = '/src/lib/loadouts/draft.svelte.ts'; const draft = (await import(/* @vite-ignore */ path)).loadoutDrafts.fitting; return JSON.stringify({ plan: draft.plan, baseline: draft.baseline, revision: draft.baseRevision }) })
    await expect(editor.locator('[data-empty-kind="implant"]')).toHaveCount(10)
    await expect(editor.locator('[data-empty-kind="booster"]')).toHaveCount(3)
    await editor.locator('[data-empty-kind="booster"][data-empty-slot="3"]').press('Enter')
    await expect(editor.locator('.plan-item-search')).toBeFocused()
    await editor.locator('.plan-item-search').fill('native third')
    await editor.locator('[data-empty-kind="implant"][data-empty-slot="2"]').click()
    await editor.locator('[data-empty-kind="booster"][data-empty-slot="3"]').click()
    await expect(editor.locator('.plan-item-search')).toHaveValue('native third')
    expect(await planSideEffects(page)).toEqual(beforeNavigation)
    expect(await page.evaluate(async () => { const path = '/src/lib/loadouts/draft.svelte.ts'; const draft = (await import(/* @vite-ignore */ path)).loadoutDrafts.fitting; return JSON.stringify({ plan: draft.plan, baseline: draft.baseline, revision: draft.baseRevision }) })).toBe(draftBeforeNavigation)
    await (await browserFixture(editor, 19540)).click()
    await renamePlan(editor, 'en', 'Native independent plan')
    await page.evaluate(() => localStorage.setItem('newfitlab.gui.characters.v1', JSON.stringify({ folders: [], characters: [
      { id: 'native-plan-pilot', name: 'Native calculation snapshot', folder: '', profile: { defaultLevel: 5, levels: { 3300: 3, 3301: 0 } } },
    ] })))
    const calculationPilot = editor.getByRole('combobox', { name: t('en', 'loadouts.calculationPilot'), exact: true })
    await calculationPilot.focus(); await calculationPilot.selectOption('roster:native-plan-pilot')
    const pilot = { name: 'Native calculation snapshot', profile: { defaultLevel: 5, levels: { 3300: 3, 3301: 0 } } }
    const orb = editor.locator('.plan-affix-orb'), benefitPanel = editor.locator('.plan-affixes')
    const beforeBenefits = await planSideEffects(page)
    await orb.click()
    await expect(benefitPanel).toBeVisible()
    await benefitPanel.focus()
    await benefitPanel.press('Escape')
    await expect(benefitPanel).not.toBeVisible()
    await expect(orb).toBeFocused()
    await expect(editor).toBeVisible()
    const afterBenefits = await planSideEffects(page)
    const { [PLAN_BENEFIT_FLOAT_KEY]: benefitPreferences, ...storage } = afterBenefits.storage
    expect(JSON.parse(benefitPreferences)).toMatchObject({ expanded: false, width: 330, height: null })
    expect({ ...afterBenefits, storage }).toEqual(beforeBenefits)
    await editor.getByRole('button', { name: t('en', 'loadouts.apply'), exact: true }).click()
    await expect(editor).not.toBeVisible()
    await expect(orb).not.toBeVisible()
    // Native picker entry keeps the independent draft before the original
    // native-close consent assertions below. This is not real-Host proof.
    const appliedBeforePicker = await planSideEffects(page)
    await page.locator('#implant-config').press('Enter')
    await expect(page.locator('#plan-picker input')).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(page.locator('#plan-picker .loadout-clear')).toBeFocused()
    await page.keyboard.press('ArrowUp')
    await expect(page.locator('#plan-picker .loadout-manage')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.locator('#implant-config')).toBeFocused()
    expect(await planSideEffects(page)).toEqual(appliedBeforePicker)
    await openPlanManager(page)
    await expect(editor.locator('.plan-name-row h2')).toHaveText('Native independent plan')
    await page.keyboard.press('Escape')
    const consent = page.locator('#loadout-quit-dialog')
    await page.locator('.window-close').click()
    await expect(consent).toBeVisible()
    await consent.locator('[data-loadout-quit-choice="cancel"]').click()
    await expect(consent).not.toBeVisible()
    expect(root.exited).toBe(false)
    expect(await page.evaluate(() => localStorage.getItem('newfitlab.gui.loadouts.v1'))).toBeNull()
    await openPlanManager(page)
    await expect(calculationPilot.locator('option:checked')).toHaveText(t('en', 'loadouts.retainedPilot', { name: pilot.name }))
    await page.keyboard.press('Escape')
    await page.locator('.window-close').click()
    await consent.locator('[data-loadout-quit-choice="save"]').click()
    await expect(page.locator('#draft-transition-dialog')).toBeVisible()
    expect(JSON.parse((await page.evaluate(() => localStorage.getItem('newfitlab.gui.loadouts.v1')))!).plans)
      .toMatchObject([{ name: 'Native independent plan', items: [{ typeId: 19540, kind: 'implant', slot: 1 }], pilot }])
    const closed = app.waitForEvent('close')
    await page.locator('[data-draft-choice="discard"]').click()
    await closed
    await root.waitForExit()
    expect(root.exitCode).toBe(0)
    console.info('[loadout native close consent]', JSON.stringify({ synthetic: true, directory, exitCode: root.exitCode, planSavedExplicitly: true }))
  })
  // The same isolated native profile, no re-seeding/clearing and no Host claim.
  await runOwnedElectron(() => _electron.launch({ args: ['.'], env }), async (app, root) => {
    const page = await app.firstWindow()
    await page.waitForURL(url => url.origin === new URL(baseURL!).origin)
    await page.goto(new URL('/#characters', baseURL).href)
    await page.locator('#plans-tab').click()
    await page.locator('#plans-panel .plan-list button').click()
    await expect(page.locator('#plans-panel').getByRole('combobox', { name: t('en', 'loadouts.calculationPilot'), exact: true }).locator('option:checked'))
      .toHaveText(t('en', 'loadouts.retainedPilot', { name: 'Native calculation snapshot' }))
    expect(JSON.parse((await page.evaluate(() => localStorage.getItem('newfitlab.gui.loadouts.v1')))!).plans[0].pilot)
      .toEqual({ name: 'Native calculation snapshot', profile: { defaultLevel: 5, levels: { 3300: 3, 3301: 0 } } })
    const closed = app.waitForEvent('close')
    await page.locator('.window-close').click(); await closed; await root.waitForExit()
    expect(root.exitCode).toBe(0)
  })
})
