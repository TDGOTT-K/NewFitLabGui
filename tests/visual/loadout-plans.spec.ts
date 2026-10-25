import { mkdirSync, mkdtempSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { _electron, expect, test, type Page } from '@playwright/test'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { t } from '../../src/lib/i18n/keyed/messages'
import type { FitInput } from '../../src/lib/engine/types'
import { cleanupActiveOwnedElectron, runOwnedElectron } from '../helpers/owned-electron'

test.afterEach(cleanupActiveOwnedElectron)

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
  await page.locator('#implant-config').click()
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
    await dialog.locator('[data-type-id="19540"]').click()
    await dialog.locator('[data-type-id="9950"]').click()
    await expect(editor.locator('[data-installed-type]')).toHaveCount(2)
    await dialog.locator('[data-type-id="42"]').click()
    await expect(editor.locator('[data-installed-type="19540"]')).toHaveCount(0)
    await expect(editor.locator('[data-installed-type="9950"]')).toHaveCount(1)
    await editor.getByRole('button', { name: t(locale, 'loadouts.remove', { typeId: 42 }), exact: true }).click()
    await dialog.locator('[data-type-id="19540"]').press('Enter')
    await editor.getByRole('textbox', { name: t(locale, 'loadouts.name'), exact: true }).fill('Opaque <b>{count} $&</b>')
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
    await page.locator('#implant-config').click()
    await editor.getByRole('button', { name: t(locale, 'loadouts.clear'), exact: true }).click()
    await page.evaluate(() => { (window as unknown as { failLoadout: boolean }).failLoadout = true })
    await editor.getByRole('button', { name: t(locale, 'loadouts.apply'), exact: true }).click()
    await expect(editor.locator('[role="status"]')).toContainText(t(locale, 'fitting.queryFailed'))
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
  await dialog.locator('[data-type-id="19540"]').click()
  await page.keyboard.press('Escape')
  await page.locator('#fit-library').click()
  await expect(page.locator('.plan-confirm[open]')).toHaveCount(1)
  await expect(page.locator('.plan-confirm[open]')).toBeVisible()
  await page.locator('.plan-confirm[open]').getByRole('button', { name: t('en', 'workbenchTitle.cancel'), exact: true }).click()
  await expect(page.locator('#editor-page')).toBeVisible()
  await page.locator('#implant-config').click()
  await expect(dialog.locator('[data-installed-type="19540"]')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await page.locator('#fit-library').click()
  await page.locator('.plan-confirm[open]').getByRole('button', { name: t('en', 'characters.confirm'), exact: true }).click()
  await expect(page).toHaveURL(/#library$/)
  // The same draft guard must remain usable after the Characters plan tab hides.
  await page.locator('a[href="#characters"]').click()
  await page.locator('#plans-tab').click()
  await page.locator('#plans-panel [data-type-id="9950"]').click()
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
  await dialog.locator('[data-type-id="19540"]').click()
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
  await dialog.locator('[data-type-id="19540"]').click()
  await dialog.getByRole('textbox', { name: t('en', 'loadouts.name'), exact: true }).fill('Independent unsaved plan')
  const libraryBefore = await page.evaluate(() => localStorage.getItem('newfitlab.gui.loadouts.v1'))
  await page.keyboard.press('Escape')
  await page.locator('#delete-personal-fit').click()
  await page.getByRole('dialog', { name: t('en', 'personal.delete'), exact: true })
    .getByRole('button', { name: t('en', 'personal.delete'), exact: true }).click()
  await expect(page).toHaveURL(/#library$/)
  await expect(dialog).toHaveCount(0)
  expect(await page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))).toBe(true)
  await page.locator('.library-row').first().click()
  await page.locator('#implant-config').click()
  await expect(dialog.getByRole('textbox', { name: t('en', 'loadouts.name'), exact: true })).toHaveValue('Independent unsaved plan')
  await expect(dialog.locator('[data-installed-type="19540"]')).toHaveCount(1)
  expect(await page.evaluate(() => localStorage.getItem('newfitlab.gui.loadouts.v1'))).toBe(libraryBefore)
})

test('quiet loadout clean selections refresh cross-editor changes and deletion', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await prepare(page, 'en', 'dark')
  await page.keyboard.press('Escape')
  await page.locator('header a[href="#characters"]').click()
  await page.locator('#plans-tab').click()
  const characters = page.locator('#plans-panel'), editor = characters.locator('.plan-editor')
  await characters.locator('[data-type-id="19540"]').click()
  await editor.getByRole('textbox', { name: t('en', 'loadouts.name'), exact: true }).fill('Shared plan')
  await editor.getByRole('button', { name: t('en', 'characters.save'), exact: true }).click()
  await page.locator('header a[href="#library"]').click()
  await page.locator('.library-row').first().click()
  await page.locator('#implant-config').click()
  const dialog = page.locator('.loadout-dialog')
  await dialog.locator('.plan-list button').click()
  await dialog.locator('[data-type-id="9950"]').click()
  await dialog.getByRole('textbox', { name: t('en', 'loadouts.name'), exact: true }).fill('Updated in fitting')
  await dialog.getByRole('button', { name: t('en', 'characters.save'), exact: true }).click()
  await page.keyboard.press('Escape')
  await page.locator('header a[href="#characters"]').click()
  await expect(editor.getByRole('textbox', { name: t('en', 'loadouts.name'), exact: true })).toHaveValue('Updated in fitting')
  await expect(editor.locator('[data-installed-type]')).toHaveCount(2)
  await editor.getByRole('textbox', { name: t('en', 'loadouts.name'), exact: true }).fill('Renamed in Characters')
  await editor.getByRole('button', { name: t('en', 'characters.save'), exact: true }).click()
  await page.locator('header a[href="#library"]').click()
  await page.locator('.library-row').first().click()
  await page.locator('#implant-config').click()
  await expect(dialog.getByRole('textbox', { name: t('en', 'loadouts.name'), exact: true })).toHaveValue('Renamed in Characters')
  await expect(dialog.locator('[data-installed-type]')).toHaveCount(2)
  await dialog.getByRole('button', { name: t('en', 'loadouts.delete'), exact: true }).click()
  await page.locator('.plan-confirm[open]').getByRole('button', { name: t('en', 'characters.confirm'), exact: true }).click()
  await page.keyboard.press('Escape')
  await page.locator('header a[href="#characters"]').click()
  await expect(editor.getByRole('textbox')).toHaveCount(0)
  await expect(characters.locator('.plan-list button')).toHaveCount(0)
})

test('quiet loadout dirty remount keeps its original revision and rejects a newer library', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await prepare(page, 'en', 'dark')
  const dialog = page.locator('.loadout-dialog')
  await dialog.locator('[data-type-id="19540"]').click()
  await dialog.getByRole('button', { name: t('en', 'characters.save'), exact: true }).click()
  await dialog.getByRole('textbox', { name: t('en', 'loadouts.name'), exact: true }).fill('Independent unsaved edit')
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
  await page.locator('#implant-config').click()
  await expect(dialog.getByRole('textbox', { name: t('en', 'loadouts.name'), exact: true })).toHaveValue('Independent unsaved edit')
  await dialog.getByRole('button', { name: t('en', 'characters.save'), exact: true }).click()
  await expect(dialog.locator('.plan-editor [role="status"]')).toHaveText(t('en', 'loadouts.conflict'))
  expect(await page.evaluate(() => localStorage.getItem('newfitlab.gui.loadouts.v1'))).toBe(newer)
  await expect(dialog.locator('[data-installed-type="19540"]')).toHaveCount(1)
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
  await page.locator('.loadout-dialog [data-type-id="19540"]').click()
  await page.locator('.loadout-dialog').getByRole('textbox', { name: t('en', 'loadouts.name'), exact: true }).fill('Independent close draft')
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
  await page.locator('#implant-config').click()
  await expect(page.locator('.loadout-dialog .plan-list button')).toHaveText('Independent close draft')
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
    await editor.locator('[data-type-id="19540"]').click()
    await editor.getByRole('textbox', { name: t('en', 'loadouts.name'), exact: true }).fill('Native independent plan')
    await editor.getByRole('button', { name: t('en', 'loadouts.apply'), exact: true }).click()
    await expect(editor).not.toBeVisible()
    const consent = page.locator('#loadout-quit-dialog')
    await page.locator('.window-close').click()
    await expect(consent).toBeVisible()
    await consent.locator('[data-loadout-quit-choice="cancel"]').click()
    await expect(consent).not.toBeVisible()
    expect(root.exited).toBe(false)
    expect(await page.evaluate(() => localStorage.getItem('newfitlab.gui.loadouts.v1'))).toBeNull()
    await page.locator('.window-close').click()
    await consent.locator('[data-loadout-quit-choice="save"]').click()
    await expect(page.locator('#draft-transition-dialog')).toBeVisible()
    expect(JSON.parse((await page.evaluate(() => localStorage.getItem('newfitlab.gui.loadouts.v1')))!).plans)
      .toMatchObject([{ name: 'Native independent plan', items: [{ typeId: 19540, kind: 'implant', slot: 1 }] }])
    const closed = app.waitForEvent('close')
    await page.locator('[data-draft-choice="discard"]').click()
    await closed
    await root.waitForExit()
    expect(root.exitCode).toBe(0)
    console.info('[loadout native close consent]', JSON.stringify({ synthetic: true, directory, exitCode: root.exitCode, planSavedExplicitly: true }))
  })
})
