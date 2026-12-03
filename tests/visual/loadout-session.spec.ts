import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { fixtureElectron as _electron } from '../helpers/fixture-electron'
import { cleanupActiveOwnedElectron, runOwnedElectron } from '../helpers/owned-electron'
import { renamePlan } from '../helpers/plan-name'
import { t } from '../../src/lib/i18n/keyed/messages'
import { LOADOUT_KEY } from '../../src/lib/loadouts/model'
import { planSessionKey, type PlanOwner } from '../../src/lib/loadouts/session'
import type { LoadoutDraft } from '../../src/lib/loadouts/draft.svelte'
type BadSession = 'malformed' | 'advanced' | 'wrong-owner' | 'unavailable'

test.afterEach(cleanupActiveOwnedElectron)
// Entirely synthetic GUI records. No old personal keys, successful Host, formulas
// or OS/session-across-shutdown persistence evidence is supplied by these fixtures.
async function seed(page: Page, theme = 'dark', bad?: BadSession) {
  await page.addInitScript(({ theme, libraryKey, fittingKey, charactersKey, bad }) => {
    Object.assign(window, { gui248Document: crypto.randomUUID() })
    localStorage.setItem('fitlab-language', 'en'); localStorage.setItem('fitlab.theme', theme)
    if (localStorage.getItem('__synthetic_gui248_seeded') !== 'yes') {
      const original = { id: 'alpha', name: 'Saved Alpha', items: [{ typeId: 19540, kind: 'implant', slot: 1 }],
        pilot: { name: 'Captured pilot', profile: { defaultLevel: 5, levels: { 3300: 0 } } } }
      const sourceVersion = { created: 1, changed: 4 }
      localStorage.setItem(libraryKey, JSON.stringify({ version: 1, revision: 7, plans: [original], versions: { alpha: sourceVersion } }))
      sessionStorage.setItem(fittingKey, JSON.stringify({ version: 1, owner: 'fitting', plan: { ...original, name: 'Unsaved Fitting' },
        baseline: JSON.stringify(original), baseRevision: 7, sourceVersion }))
      sessionStorage.setItem(charactersKey, JSON.stringify({ version: 1, owner: 'characters', plan: { id: 'beta', name: 'Unsaved Characters', items: [] }, baseline: '', baseRevision: 7 }))
      localStorage.setItem('__synthetic_gui248_seeded', 'yes')
    }
    if (bad && sessionStorage.getItem('__248_bad') !== 'seeded') {
      if (bad === 'malformed') sessionStorage.setItem(fittingKey, '{broken')
      else if (bad !== 'unavailable') {
        const data = JSON.parse(sessionStorage.getItem(fittingKey)!); if (bad === 'advanced') data.plan.enabledSideEffects = []; else data.owner = 'characters'
        sessionStorage.setItem(fittingKey, JSON.stringify(data))
      }
      sessionStorage.setItem('__248_bad', 'seeded')
    }
    if (bad === 'unavailable') {
      const get = Storage.prototype.getItem
      Storage.prototype.getItem = function(key) { if (this === sessionStorage && key === fittingKey) throw Error('synthetic'); return get.call(this, key) }
    }
  }, { theme, libraryKey: LOADOUT_KEY, fittingKey: planSessionKey('fitting'), charactersKey: planSessionKey('characters'), bad })
}
async function catalog(page: Page) {
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    workbench.catalogClient = { source: 'engine', search: async () => ({ source: 'engine', items: [] }),
      type: async () => ({ status: 'unavailable', reason: 'synthetic' }),
      loadout: async () => ({ status: 'unavailable', reason: 'synthetic' }),
      requirements: async () => ({ status: 'unavailable', reason: 'synthetic' }),
      rack: async () => ({ status: 'unavailable', reason: 'synthetic' }), charges: async () => ({ status: 'unavailable', reason: 'synthetic' }) }
  })
}
async function fitting(page: Page) {
  await catalog(page)
  if (!await page.locator('#implant-config').isVisible()) await page.locator('.library-row').first().click()
  await page.locator('#implant-config').click()
  await page.locator('#plan-picker .loadout-manage').click()
  return page.locator('.loadout-dialog .plan-editor')
}
const sessionBytes = (page: Page, owner: PlanOwner) => page.evaluate(key => sessionStorage.getItem(key), planSessionKey(owner))
const libraryBytes = (page: Page) => page.evaluate(key => localStorage.getItem(key), LOADOUT_KEY)
const drafts = (page: Page) => page.evaluate(async () => {
  const path = '/src/lib/loadouts/draft.svelte.ts', { loadoutDrafts } = await import(/* @vite-ignore */ path)
  const snapshot = (draft: LoadoutDraft) => ({
    plan: JSON.parse(JSON.stringify(draft.plan)), baseline: draft.baseline, revision: draft.baseRevision, dirty: draft.dirty, busy: draft.busy,
  })
  return { fitting: snapshot(loadoutDrafts.fitting), characters: snapshot(loadoutDrafts.characters) }
})

async function reloadWithOwnedConsent(page: Page) {
  const previous = await page.evaluate(() => (window as unknown as { gui248Document: string }).gui248Document)
  // Accept the actual owned document prompt; do not disable the unload guard.
  await Promise.all([
    page.waitForEvent('dialog').then(async dialog => { expect(dialog.type()).toBe('beforeunload'); await dialog.accept() }),
    page.reload(),
  ])
  expect(await page.evaluate(() => (window as unknown as { gui248Document: string }).gui248Document)).not.toBe(previous)
}
for (const theme of ['dark', 'light']) {
  test(`plan document session ${theme}: exact saved/new hydration, visible dirty state, no auto-save/apply`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    await seed(page, theme); await page.goto('/#library')
    const before = await drafts(page), saved = await libraryBytes(page)
    const editor = await fitting(page)
    await expect(editor.locator('.plan-name-heading')).toHaveText('Unsaved Fitting')
    await expect(editor.locator('select option[value="snapshot"]')).toHaveText(t('en', 'loadouts.retainedPilot', { name: 'Captured pilot' }))
    await expect(editor).toContainText(t('en', 'loadouts.sessionRestored'))
    await expect(page.locator('.loadout-dialog .plan-list button')).toHaveAttribute('aria-pressed', 'true')
    const installed = await page.evaluate(async () => { const path = '/src/lib/workbench/store.svelte.ts'; return JSON.stringify((await import(/* @vite-ignore */ path)).workbench.fitting) })
    await renamePlan(editor, 'en', 'Document-only edit')
    await expect.poll(async () => JSON.parse((await sessionBytes(page, 'fitting'))!).plan.name).toBe('Document-only edit')
    expect(await libraryBytes(page)).toBe(saved)
    expect(await page.evaluate(async () => { const path = '/src/lib/workbench/store.svelte.ts'; return JSON.stringify((await import(/* @vite-ignore */ path)).workbench.fitting) })).toBe(installed)
    await reloadWithOwnedConsent(page)
    expect((await drafts(page)).fitting).toMatchObject({ dirty: true, revision: 7, baseline: before.fitting.baseline,
      plan: { id: 'alpha', name: 'Document-only edit', pilot: before.fitting.plan.pilot } })
    expect((await drafts(page)).characters).toEqual(before.characters)
    expect(await libraryBytes(page)).toBe(saved)
    const reopened = await fitting(page)
    await expect(reopened.locator('.plan-name-heading')).toHaveText('Document-only edit')
    await expect(reopened.locator('[data-installed-type="19540"]')).toHaveCount(1)
    const style = await reopened.locator('.plan-session-status').evaluate(node => {
      const css = getComputedStyle(node), root = node.closest('.plan-editor')!
      return { font: css.fontSize, line: css.lineHeight, color: css.color, expected: getComputedStyle(root).color,
        overflow: node.scrollWidth > node.clientWidth }
    })
    expect(style).toMatchObject({ font: '12px', line: '19.2px', overflow: false }); expect(style.color).toBe(style.expected)
  })
}
test('plan session: clipboard Cancel retains both caches and confirmed Paste recovers only its new draft', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await seed(page); await page.goto('/#characters'); await catalog(page); await page.locator('#plans-tab').click()
  const root = page.locator('#plans-panel .loadout-plans')
  const saved = await libraryBytes(page), fittingCache = await sessionBytes(page, 'fitting')
  const charactersCache = await sessionBytes(page, 'characters')
  const paste = () => root.locator('.plan-paste').evaluate(node => {
    const data = new DataTransfer()
    data.setData('text/plain', JSON.stringify({ format: 'fitlab-loadout',
      plan: { name: 'Synthetic session paste', implants: [], boosters: [] } }))
    return !node.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  const confirmation = page.locator('.plan-confirm[open]')
  expect(await paste()).toBe(true)
  await confirmation.getByRole('button', { name: t('en', 'workbenchTitle.cancel'), exact: true }).click()
  expect(await sessionBytes(page, 'characters')).toBe(charactersCache)
  expect(await paste()).toBe(true)
  await confirmation.getByRole('button', { name: t('en', 'characters.confirm'), exact: true }).click()
  await expect(root.locator('.plan-name-heading')).toHaveText('Synthetic session paste · 副本')
  const pasted = (await drafts(page)).characters
  expect(pasted.dirty).toBe(true); expect(pasted.baseline).toBe(''); expect(pasted.plan.id).not.toBe('beta')
  await reloadWithOwnedConsent(page)
  expect((await drafts(page)).characters).toEqual(pasted)
  expect(await sessionBytes(page, 'fitting')).toBe(fittingCache)
  expect(await libraryBytes(page)).toBe(saved)
})
test('plan session: route retention and Cancel preserve both owners; confirmed discard retires only fitting', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await seed(page); await page.goto('/#library'); await fitting(page)
  const original = await sessionBytes(page, 'fitting'), other = await sessionBytes(page, 'characters'), saved = await libraryBytes(page)
  await page.keyboard.press('Escape'); await page.locator('#fit-library').click()
  await page.locator('.plan-confirm[open]').getByRole('button', { name: t('en', 'workbenchTitle.cancel'), exact: true }).click()
  expect(await sessionBytes(page, 'fitting')).toBe(original)
  await fitting(page); await page.keyboard.press('Escape'); await page.locator('#fit-library').click()
  await page.locator('.plan-confirm[open]').getByRole('button', { name: t('en', 'characters.confirm'), exact: true }).click()
  await expect(page).toHaveURL(/#library$/)
  expect(await sessionBytes(page, 'fitting')).toBeNull(); expect(await sessionBytes(page, 'characters')).toBe(other); expect(await libraryBytes(page)).toBe(saved)
  await page.evaluate(() => { location.hash = '#characters' }); await catalog(page); await page.locator('#plans-tab').click()
  await expect(page.locator('#plans-panel .plan-name-heading')).toHaveText('Unsaved Characters')
})
test('plan session: explicit same-ID Save retires only its owner and remains saved after document recreation', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await seed(page); await page.goto('/#library'); const editor = await fitting(page), other = await sessionBytes(page, 'characters')
  await editor.getByRole('button', { name: t('en', 'characters.save'), exact: true }).click()
  await expect(editor).toContainText(t('en', 'loadouts.saved'))
  expect(await sessionBytes(page, 'fitting')).toBeNull(); expect(await sessionBytes(page, 'characters')).toBe(other)
  expect(JSON.parse((await libraryBytes(page))!)).toMatchObject({ revision: 8, plans: [{ id: 'alpha', name: 'Unsaved Fitting' }] })
  await reloadWithOwnedConsent(page)
  const recovered = await drafts(page)
  expect(recovered.fitting).toMatchObject({ dirty: false, revision: 8, plan: { id: 'alpha', name: 'Unsaved Fitting' } })
  expect(await sessionBytes(page, 'fitting')).toBeNull()
  expect(recovered.characters.dirty).toBe(true)
  const reopened = await fitting(page)
  await page.locator('.loadout-dialog .plan-list button').click()
  await expect(reopened.locator('.plan-name-heading')).toHaveText('Unsaved Fitting')
  expect((await drafts(page)).fitting.dirty).toBe(false)
})
for (const reason of ['conflict', 'library-corrupt', 'library-denied', 'quota'] as const) {
  test(`plan session: ${reason} keeps original cache, draft and installed snapshot`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    await seed(page); await page.goto('/#library'); const editor = await fitting(page)
    const before = await drafts(page), cached = await sessionBytes(page, 'fitting')
    await page.evaluate(({ reason, key, sessionKey }) => {
      if (reason === 'conflict') { const data = JSON.parse(localStorage.getItem(key)!); data.revision++; data.plans[0].name = 'Other editor'; localStorage.setItem(key, JSON.stringify(data)) }
      if (reason === 'library-corrupt') localStorage.setItem(key, 'broken saved original')
      const read = Storage.prototype.getItem, write = Storage.prototype.setItem
      Storage.prototype.getItem = function(k) { if (reason === 'library-denied' && this === localStorage && k === key) throw Error('synthetic'); return read.call(this, k) }
      // If the library write fails, even an unavailable session recovery writer
      // must not cost the original cache: no retirement should have occurred.
      Storage.prototype.setItem = function(k, v) {
        if (reason === 'quota' && (this === localStorage && k === key || this === sessionStorage && k === sessionKey)) throw Error('synthetic')
        write.call(this, k, v)
      }
    }, { reason, key: LOADOUT_KEY, sessionKey: planSessionKey('fitting') })
    await editor.getByRole('button', { name: t('en', 'characters.save'), exact: true }).click()
    await expect(editor).toContainText(t('en', reason === 'conflict' ? 'loadouts.conflict' : reason === 'library-corrupt' ? 'loadouts.libraryCorrupt'
      : reason === 'library-denied' ? 'loadouts.libraryUnavailable' : 'loadouts.storageFailed'))
    expect(await sessionBytes(page, 'fitting')).toBe(cached); expect(await drafts(page)).toEqual(before)
  })
}
test('plan session: acknowledged Save reports cache retirement failure without undoing the saved record', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await seed(page); await page.goto('/#library'); const editor = await fitting(page)
  const before = await drafts(page), cached = await sessionBytes(page, 'fitting'), other = await sessionBytes(page, 'characters')
  const saved = JSON.parse((await libraryBytes(page))!)
  await page.evaluate(sessionKey => {
    const remove = Storage.prototype.removeItem
    Storage.prototype.removeItem = function(k) { if (this === sessionStorage && k === sessionKey) throw Error('synthetic'); remove.call(this, k) }
  }, planSessionKey('fitting'))
  await editor.getByRole('button', { name: t('en', 'characters.save'), exact: true }).click()
  await expect(editor).toContainText(t('en', 'loadouts.saved'))
  await expect(editor).toContainText(t('en', 'loadouts.sessionFailed'))
  const after = await drafts(page)
  expect(after.fitting).toEqual({ ...before.fitting, baseline: JSON.stringify(before.fitting.plan), revision: 8, dirty: false })
  expect(after.characters).toEqual(before.characters)
  expect(JSON.parse((await libraryBytes(page))!)).toEqual({ ...saved, revision: 8, plans: [before.fitting.plan],
    versions: { alpha: { created: 1, changed: 8 } } })
  expect(await sessionBytes(page, 'fitting')).toBe(cached); expect(await sessionBytes(page, 'characters')).toBe(other)
})
test('plan session: a cache quota failure leaves the new edit live and preserves the prior snapshot', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await seed(page); await page.goto('/#library'); const editor = await fitting(page)
  const cached = await sessionBytes(page, 'fitting'), other = await sessionBytes(page, 'characters'), saved = await libraryBytes(page)
  await page.evaluate(sessionKey => {
    const set = Storage.prototype.setItem
    Storage.prototype.setItem = function(key, value) {
      if (this === sessionStorage && key === sessionKey) throw new DOMException('Synthetic cache quota', 'QuotaExceededError')
      set.call(this, key, value)
    }
  }, planSessionKey('fitting'))
  await renamePlan(editor, 'en', 'New edit kept in memory')
  await expect(editor.locator('.plan-name-heading')).toHaveText('New edit kept in memory')
  await expect(editor.locator('.plan-session-status')).toHaveText(t('en', 'loadouts.sessionFailed'))
  expect(await sessionBytes(page, 'fitting')).toBe(cached)
  expect(await sessionBytes(page, 'characters')).toBe(other)
  expect(await libraryBytes(page)).toBe(saved)
})
for (const bad of ['malformed', 'advanced', 'wrong-owner', 'unavailable'] as const) {
  test(`plan session: ${bad} cache preserves originals while the live editor can discard and Save`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    await seed(page, 'dark', bad)
    await page.goto('/#library'); const editor = await fitting(page)
    const notice = editor.locator('.plan-session-status')
    await expect(notice).toHaveText(t('en', 'loadouts.sessionFailed'))
    await expect(editor.locator('.plan-name-heading')).toHaveText('Saved Alpha')
    // Inspect fixture bytes even when the application's getItem is denied.
    const originalCache = () => page.evaluate(key => sessionStorage[key], planSessionKey('fitting'))
    const raw = await originalCache(), other = await sessionBytes(page, 'characters'), saved = await libraryBytes(page)
    expect(raw).toBeTruthy()
    expect(other).toBeTruthy()
    await renamePlan(editor, 'en', 'Live draft to discard')
    await page.locator('.loadout-dialog .plan-list button').click()
    const confirmation = page.locator('.plan-confirm[open]')
    await confirmation.getByRole('button', { name: t('en', 'workbenchTitle.cancel'), exact: true }).click()
    await expect(editor.locator('.plan-name-heading')).toHaveText('Live draft to discard')
    await page.locator('.loadout-dialog .plan-list button').click()
    await confirmation.getByRole('button', { name: t('en', 'characters.confirm'), exact: true }).click()
    await expect(editor.locator('.plan-name-heading')).toHaveText('Saved Alpha')
    expect(await libraryBytes(page)).toBe(saved)
    expect(await originalCache()).toBe(raw)
    await renamePlan(editor, 'en', 'Live draft to save')
    await editor.getByRole('button', { name: t('en', 'characters.save'), exact: true }).click()
    await expect(editor.locator('.plan-action-status')).toHaveText(t('en', 'loadouts.saved'))
    await expect(notice).toHaveText(t('en', 'loadouts.sessionFailed'))
    expect(JSON.parse((await libraryBytes(page))!)).toMatchObject({
      revision: 8, plans: [{ id: 'alpha', name: 'Live draft to save', pilot: { profile: { levels: { 3300: 0 } } } }],
    })
    expect(await originalCache()).toBe(raw)
    expect(await sessionBytes(page, 'characters')).toBe(other)
  })
}
test('native synthetic plan session: document reload restores; Cancel retains; final Discard ends that session only', async ({ baseURL }, info) => {
  test.skip(info.project.name !== 'new')
  const directory = mkdtempSync(join(tmpdir(), 'newfitlab-plan-session-248-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_ENGINE_DLL; delete env.FITLAB_MARKET_CONSENT
  env.FITLAB_DEV_URL = baseURL!; env.FITLAB_GUI_DATA_ROOT = directory; env.FITLAB_ENGINE_EXECUTABLE = '__unavailable_plan_session_engine__'
  let saved: string | null = null
  await runOwnedElectron(() => _electron.launch({ args: ['.'], env }), async (app, root) => {
    const page = await app.firstWindow(); await page.waitForURL(url => url.origin === new URL(baseURL!).origin)
    await seed(page); await page.goto(new URL('/desktop.html#library', baseURL).href); await page.reload()
    await expect.poll(async () => (await drafts(page)).fitting.dirty).toBe(true)
    saved = await libraryBytes(page)
    await page.evaluate(() => { location.hash = '#characters' }); await catalog(page); await page.locator('#plans-tab').click()
    await expect(page.locator('#plans-panel .plan-name-heading')).toHaveText('Unsaved Characters')
    const previous = await page.evaluate(() => (window as unknown as { gui248Document: string }).gui248Document)
    await page.reload()
    expect(await page.evaluate(() => (window as unknown as { gui248Document: string }).gui248Document)).not.toBe(previous)
    await expect(page.locator('#characters-page')).toBeVisible()
    expect((await drafts(page)).fitting.plan.name).toBe('Unsaved Fitting')
    const cache = await sessionBytes(page, 'fitting')
    const other = await sessionBytes(page, 'characters')
    const quit = page.locator('#loadout-quit-dialog')
    await page.locator('.window-close').click()
    await expect(quit).toContainText('Unsaved Fitting')
    await quit.locator('[data-loadout-quit-choice="discard"]').click()
    await expect(quit).toContainText('Unsaved Characters')
    await quit.locator('[data-loadout-quit-choice="cancel"]').click()
    await expect(quit).not.toBeVisible()
    expect(root.exited).toBe(false)
    expect(await sessionBytes(page, 'fitting')).toBe(cache)
    expect(await sessionBytes(page, 'characters')).toBe(other)
    const closed = app.waitForEvent('close')
    await page.locator('.window-close').click()
    await expect(quit).toContainText('Unsaved Fitting')
    await quit.locator('[data-loadout-quit-choice="discard"]').click()
    await expect(quit).toContainText('Unsaved Characters')
    await quit.locator('[data-loadout-quit-choice="discard"]').click()
    await closed; await root.waitForExit(); expect(root.exitCode).toBe(0)
  })
  // New BrowserWindow/app session. This checks intentional Discard, NOT generic
  // survival across crash, full OS/browser shutdown or a different session.
  await runOwnedElectron(() => _electron.launch({ args: ['.'], env }), async (app) => {
    const page = await app.firstWindow(); await page.waitForURL(url => url.origin === new URL(baseURL!).origin)
    await expect.poll(async () => (await drafts(page)).characters.plan?.name).toBe('Saved Alpha')
    const restarted = await drafts(page)
    expect(restarted.fitting.dirty).toBe(false)
    expect(restarted.characters.dirty).toBe(false)
    expect(await sessionBytes(page, 'fitting')).toBeNull()
    expect(await sessionBytes(page, 'characters')).toBeNull()
    expect(await libraryBytes(page)).toBe(saved)
  })
})

test('native plan Save acknowledgement and cache warning remain visible until a separate close decision', async ({ baseURL }, info) => {
  test.skip(info.project.name !== 'new')
  const directory = mkdtempSync(join(tmpdir(), 'newfitlab-plan-session-save-warning-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_ENGINE_DLL; delete env.FITLAB_MARKET_CONSENT
  env.FITLAB_DEV_URL = baseURL!; env.FITLAB_GUI_DATA_ROOT = directory; env.FITLAB_ENGINE_EXECUTABLE = '__unavailable_plan_session_engine__'
  await runOwnedElectron(() => _electron.launch({ args: ['.'], env }), async (app, root) => {
    const page = await app.firstWindow(); await page.waitForURL(url => url.origin === new URL(baseURL!).origin)
    await seed(page); await page.goto(new URL('/#library', baseURL).href); await page.reload()
    await expect.poll(async () => (await drafts(page)).fitting.dirty).toBe(true)
    const before = await drafts(page), cached = await sessionBytes(page, 'fitting'), other = await sessionBytes(page, 'characters')
    await page.evaluate(sessionKey => {
      const remove = Storage.prototype.removeItem
      Storage.prototype.removeItem = function(k) { if (this === sessionStorage && k === sessionKey) throw Error('synthetic'); remove.call(this, k) }
    }, planSessionKey('fitting'))
    await page.locator('.window-close').click()
    const dialog = page.locator('#loadout-quit-dialog')
    await dialog.locator('[data-loadout-quit-choice="save"]').click()
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('[role="status"]')).toHaveText(t('en', 'loadouts.saved'))
    await expect(dialog.locator('[role="alert"]')).toHaveText(t('en', 'loadouts.sessionFailed'))
    expect(root.exited).toBe(false)
    const persisted = await libraryBytes(page)
    expect(JSON.parse(persisted!)).toMatchObject({ revision: 8, plans: [before.fitting.plan] })
    const after = await drafts(page)
    expect(after.fitting).toEqual({ ...before.fitting, baseline: JSON.stringify(before.fitting.plan), revision: 8, dirty: false })
    expect(after.characters).toEqual(before.characters)
    await dialog.locator('[data-loadout-quit-choice="cancel"]').click()
    expect(root.exited).toBe(false)
    expect(await drafts(page)).toEqual(after)
    expect(await libraryBytes(page)).toBe(persisted)
    expect(await sessionBytes(page, 'fitting')).toBe(cached); expect(await sessionBytes(page, 'characters')).toBe(other)
    // A separate explicit close decision handles the remaining dirty owner;
    // normal exit, not forced test teardown, ends this isolated app session.
    const closed = app.waitForEvent('close')
    await page.locator('.window-close').click()
    await dialog.locator('[data-loadout-quit-choice="discard"]').click()
    await closed; await root.waitForExit(); expect(root.exitCode).toBe(0)
  })
})
