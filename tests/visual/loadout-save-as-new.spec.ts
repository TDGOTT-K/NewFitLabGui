import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { fixtureElectron as _electron } from '../helpers/fixture-electron'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { t } from '../../src/lib/i18n/keyed/messages'
import { cleanupActiveOwnedElectron, runOwnedElectron } from '../helpers/owned-electron'
import { renamePlan } from '../helpers/plan-name'

test.afterEach(cleanupActiveOwnedElectron)
type Surface = 'characters' | 'fitting'
const key = 'newfitlab.gui.loadouts.v1'
// Isolated basic GUI records, NOT authoritative item/effect or Host evidence.
const plans = [
  { id: 'alpha', name: 'Fixture Alpha', items: [{ typeId: 19540, kind: 'implant', slot: 1 }, { typeId: 9950, kind: 'booster', slot: 1 }] },
  { id: 'beta', name: 'Fixture Beta', items: [] },
  { id: 'collision', name: 'Saved Alpha · 副本', items: [] },
]
async function prepare(page: Page, locale: Language, theme: string, surface: Surface, url = '/#library', native = false) {
  await page.addInitScript(({ key, plans, locale, theme }) => {
    // Missing-key seed only: never replace saved results during document/restart readback.
    if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify({ version: 1, revision: 7, plans }))
    localStorage.setItem('fitlab-language', locale); localStorage.setItem('fitlab.theme', theme)
  }, { key, plans, locale, theme })
  await page.goto(url); if (native) await page.reload()
  await instrument(page)
  if (surface === 'fitting') {
    await page.locator('.library-row').first().click()
    await page.locator('#implant-config').click()
    await page.locator('#plan-picker .loadout-manage').click()
  } else {
    await page.getByRole('link', { name: t(locale, 'shell.characters'), exact: true }).click()
    await page.locator('#plans-tab').click()
  }
  await page.evaluate(async ({ surface, beta }) => {
    const path = '/src/lib/loadouts/draft.svelte.ts', { loadoutDrafts } = await import(/* @vite-ignore */ path)
    const other = loadoutDrafts[surface === 'fitting' ? 'characters' : 'fitting']
    other.plan = structuredClone(beta); other.baseline = JSON.stringify(beta); other.baseRevision = 7
  }, { surface, beta: plans[1]! })
  const root = page.locator(surface === 'fitting' ? '.loadout-dialog' : '#plans-panel')
  await expect(root).toBeVisible()
  return root
}
async function instrument(page: Page) {
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    const calls = { writes: 0, apply: 0, evaluate: 0, metadata: 0 }
    const get = Storage.prototype.getItem, set = Storage.prototype.setItem
    const fixture = { calls, get, failRead: false, failWrite: false }
    Object.assign(window, { planSaveFixture: fixture })
    Storage.prototype.getItem = function(k) { if (k === 'newfitlab.gui.loadouts.v1' && fixture.failRead) throw new Error('Synthetic denied read'); return get.call(this, k) }
    Storage.prototype.setItem = function(k, v) {
      if (k === 'newfitlab.gui.loadouts.v1') { calls.writes++; if (fixture.failWrite) throw new Error('Synthetic quota failure') }
      set.call(this, k, v)
    }
    workbench.catalogClient = { ...workbench.catalogClient, source: 'unavailable',
      search: async () => { throw new Error('Synthetic unavailable search') },
      type: async () => ({ status: 'unavailable', reason: 'Synthetic unavailable names' }),
      loadout: async () => { calls.metadata++; return { status: 'unavailable', reason: 'Synthetic unavailable metadata' } },
    }
    workbench.engineClient = { evaluateFit: async () => { calls.evaluate++; throw new Error('Synthetic unavailable engine') } }
    workbench.applyLoadout = async () => { calls.apply++; return false }
  })
}
async function state(page: Page, surface: Surface) {
  return page.evaluate(async surface => {
    const path = '/src/lib/loadouts/draft.svelte.ts', store = '/src/lib/workbench/store.svelte.ts'
    const { loadoutDrafts } = await import(/* @vite-ignore */ path), { workbench } = await import(/* @vite-ignore */ store)
    const owner = loadoutDrafts[surface], other = loadoutDrafts[surface === 'characters' ? 'fitting' : 'characters']
    const fixture = (window as unknown as { planSaveFixture: { get: Storage['getItem']; calls: object } }).planSaveFixture
    return JSON.parse(JSON.stringify({ plan: owner.plan, baseline: owner.baseline, revision: owner.baseRevision, dirty: owner.dirty,
      other: { plan: other.plan, baseline: other.baseline, revision: other.baseRevision }, fit: workbench.snapshot(), past: workbench.past, future: workbench.future,
      raw: fixture.get.call(localStorage, 'newfitlab.gui.loadouts.v1'), calls: fixture.calls }))
  }, surface)
}
function independent(before: Awaited<ReturnType<typeof state>>, after: Awaited<ReturnType<typeof state>>) {
  for (const k of ['other', 'fit', 'past', 'future']) expect(after[k]).toEqual(before[k])
  for (const k of ['apply', 'evaluate', 'metadata']) expect(after.calls[k]).toBe(before.calls[k])
}

for (const locale of Object.keys(languages) as Language[]) for (const theme of ['dark', 'light']) for (const surface of ['characters', 'fitting'] as const) {
  test(`explicit same-ID Save versus saved independent plan ${locale}/${theme}/${surface}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const root = await prepare(page, locale, theme, surface), editor = root.locator('.plan-editor')
    const name = editor.locator('.plan-name-row h2')
    const rename = editor.getByRole('button', { name: t(locale, 'loadouts.editName'), exact: true })
    const more = editor.getByRole('button', { name: t(locale, 'loadouts.moreActions'), exact: true })
    const action = root.getByRole('menuitem', { name: t(locale, 'loadouts.saveAsNew'), exact: true })
    await root.locator('.plan-list .plan-entry-name').filter({ hasText: /^Fixture Alpha$/ }).click()
    await renamePlan(editor, locale, 'Saved Alpha')
    const before = await state(page, surface)
    await editor.getByRole('button', { name: t(locale, 'characters.save'), exact: true }).click()
    const same = await state(page, surface)
    expect(same.plan.id).toBe('alpha'); expect(same.dirty).toBe(false)
    expect(JSON.parse(same.raw).plans).toEqual([{ ...plans[0], name: 'Saved Alpha' }, ...plans.slice(1)])
    await expect(more).toBeVisible(); await more.press('Enter'); await expect(action).toBeFocused()
    await expect(root.getByRole('menuitem', { name: t(locale, 'loadouts.restoreSaved'), exact: true })).toHaveCount(0)
    expect(await root.locator('.plan-actions-menu').evaluate(node => [node, ...node.querySelectorAll('button')]
      .some(element => element.scrollWidth > element.clientWidth || element.getBoundingClientRect().left < 0 || element.getBoundingClientRect().right > innerWidth))).toBe(false)
    await page.keyboard.press('Enter')
    await expect(name).toHaveText('Saved Alpha · 副本 2'); await expect(rename).toBeFocused()
    const first = await state(page, surface), library = JSON.parse(first.raw)
    expect(first.plan.id).not.toBe('alpha'); expect(first.plan.id).not.toBe('beta')
    expect(first.dirty).toBe(false); expect(first.baseline).toBe(JSON.stringify(first.plan)); expect(first.revision).toBe(9)
    expect(library.plans).toEqual([...JSON.parse(same.raw).plans, first.plan])
    await expect(root.locator('.plan-list [aria-pressed="true"] .plan-entry-name')).toHaveText(first.plan.name)
    await expect(editor.locator('.plan-action-status')).toContainText(t(locale, 'loadouts.savedAsNew', { name: first.plan.name }))
    independent(before, first)
    await renamePlan(editor, locale, 'Dirty independent copy'); await more.click()
    await expect(root.getByRole('menuitem', { name: t(locale, 'loadouts.restoreSaved'), exact: true })).toBeVisible()
    await action.click(); await expect(name).toHaveText('Dirty independent copy · 副本')
    const second = await state(page, surface)
    expect(second.plan.id).not.toBe(first.plan.id); expect(second.dirty).toBe(false)
    expect(JSON.parse(second.raw).plans).toEqual([...library.plans, second.plan])
    expect(second.calls.writes).toBe(3); independent(before, second)
    await renamePlan(editor, locale, 'Later unsaved edit')
    expect((await state(page, surface)).raw).toBe(second.raw)
  })
}

for (const [surface, theme] of [['characters', 'light'], ['fitting', 'dark']] as const) {
  test(`portable plan exchange keeps the active draft and rejects unverified input ${surface}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const root = await prepare(page, 'en', theme, surface)
    const editor = root.locator('.plan-editor')
    await root.locator('.plan-list .plan-entry-name').filter({ hasText: /^Fixture Alpha$/ }).click()
    const more = editor.getByRole('button', { name: t('en', 'loadouts.moreActions'), exact: true })
    const dialog = root.locator('.plan-share-dialog[open]')
    for (const mode of ['planShare.text', 'planShare.image'] as const) {
      if (mode === 'planShare.image') await renamePlan(editor, 'en', 'Unsaved snapshot')
      const before = await state(page, surface)
      await more.press('Enter')
      await root.getByRole('menuitem', { name: t('en', mode), exact: true }).press('Enter')
      await expect(root.locator('.plan-actions-menu')).toBeHidden()
      await expect(dialog).toHaveAccessibleName(t('en', mode))
      await expect(dialog.locator('[translate=no]')).toHaveText(before.plan.name)
      await expect(dialog.getByRole('status')).toHaveText(t('en', 'planShare.exportUnavailable'))
      await expect(dialog.locator('textarea, img, a[download]')).toHaveCount(0)
      await page.keyboard.press('Escape')
      await expect(more).toBeFocused()
      expect(await state(page, surface)).toEqual(before)
    }

    const before = await state(page, surface)
    const open = root.locator('.plan-library-import')
    await open.click()
    const confirm = page.locator('.plan-confirm[open]')
    await confirm.getByRole('button', { name: t('en', 'workbenchTitle.cancel'), exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await open.click()
    await confirm.getByRole('button', { name: t('en', 'characters.confirm'), exact: true }).click()
    const field = dialog.locator('textarea'), feedback = dialog.getByRole('status')
    await expect(field).toBeFocused()
    await field.fill('{}')
    await dialog.getByRole('button', { name: t('en', 'planShare.check') }).click()
    await expect(feedback).toHaveText(t('en', 'planShare.header'))
    await dialog.locator('input[type=file]').setInputFiles([
      { name: 'header.txt', mimeType: 'text/plain', buffer: Buffer.from('FITLAB-PLAN/4\r\n{}') },
      { name: 'ignored.json', mimeType: 'application/json', buffer: Buffer.from('not JSON') },
    ])
    await expect(field).toHaveValue('FITLAB-PLAN/4\n{}')
    await expect(feedback).toHaveText(t('en', 'planShare.unverified'))
    await expect(dialog.getByRole('button', { name: t('en', 'planShare.importAsNew') })).toBeDisabled()
    await dialog.getByRole('button', { name: t('en', 'planShare.clear') }).click()
    await expect(field).toHaveValue('')
    await expect(field).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(open).toBeFocused()
    expect(await state(page, surface)).toEqual(before)
  })
}

for (const theme of ['dark', 'light']) {
  test(`saved plan menu keyboard, measured tokens and repeated collision ${theme}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const root = await prepare(page, 'en', theme, 'characters'), editor = root.locator('.plan-editor')
    const name = editor.locator('.plan-name-row h2')
    const more = editor.getByRole('button', { name: t('en', 'loadouts.moreActions'), exact: true })
    const save = root.getByRole('menuitem', { name: t('en', 'loadouts.saveAsNew'), exact: true })
    const rollback = root.getByRole('menuitem', { name: t('en', 'loadouts.restoreSaved'), exact: true })
    await root.locator('.plan-list .plan-entry-name').filter({ hasText: /^Fixture Alpha$/ }).click()
    await renamePlan(editor, 'en', 'Saved Alpha')
    await more.click(); await expect(save).toBeFocused()
    await page.keyboard.press('ArrowDown'); await expect(rollback).toBeFocused()
    const text = root.getByRole('menuitem', { name: t('en', 'planShare.text'), exact: true })
    const image = root.getByRole('menuitem', { name: t('en', 'planShare.image'), exact: true })
    await page.keyboard.press('ArrowDown'); await expect(text).toBeFocused()
    await page.keyboard.press('ArrowDown'); await expect(image).toBeFocused()
    await page.keyboard.press('ArrowDown'); await expect(save).toBeFocused()
    await page.keyboard.press('ArrowUp'); await expect(image).toBeFocused()
    await page.keyboard.press('Home'); await expect(save).toBeFocused(); await page.keyboard.press('End'); await expect(image).toBeFocused()
    const menu = root.locator('.plan-actions-menu')
    expect(await menu.evaluate(node => {
      const style = getComputedStyle(node), item = getComputedStyle(node.querySelector('button')!), frame = getComputedStyle(node.parentElement!.querySelector('.loadout-plans')!)
      return { width: style.width, padding: style.padding, font: style.fontSize, itemPadding: item.padding,
        tokenColor: style.color === frame.color, tokenPanel: style.backgroundColor === frame.backgroundColor,
        overflow: node.scrollWidth > node.clientWidth, fits: node.getBoundingClientRect().right <= innerWidth }
    })).toEqual({ width: '205px', padding: '5px', font: '12px', itemPadding: '9px', tokenColor: true, tokenPanel: true, overflow: false, fits: true })
    await page.keyboard.press('Escape'); await expect(menu).not.toBeVisible(); await expect(more).toBeFocused()
    await more.click(); await save.click(); await expect(name).toHaveText('Saved Alpha · 副本 2')
    await root.locator('.plan-list .plan-entry-name').filter({ hasText: /^Fixture Alpha$/ }).click()
    await renamePlan(editor, 'en', 'Saved Alpha')
    await more.click(); await save.click(); await expect(name).toHaveText('Saved Alpha · 副本 3')
    // Route reentry retains the clean copy. A new document defaults to the
    // first saved plan and the user can explicitly select the saved copy.
    const saved = await state(page, 'characters')
    await page.getByRole('link', { name: t('en', 'shell.library'), exact: true }).click()
    await expect(page).toHaveURL(/#library$/)
    await page.getByRole('link', { name: t('en', 'shell.characters'), exact: true }).click()
    await expect(page).toHaveURL(/#characters$/)
    await page.locator('#plans-tab').click()
    await expect(name).toHaveText(saved.plan.name)
    await page.reload(); await instrument(page); await page.locator('#plans-tab').click()
    await expect(root.locator('.plan-list [data-plan-id="alpha"]')).toHaveAttribute('aria-pressed', 'true')
    await expect(name).toHaveText(plans[0]!.name)
    await root.locator('.plan-list').getByText(saved.plan.name, { exact: true }).click()
    await expect(name).toHaveText(saved.plan.name)
    const reopened = await state(page, 'characters')
    expect(reopened.plan).toEqual(saved.plan); expect(reopened.raw).toBe(saved.raw); expect(reopened.dirty).toBe(false)
  })
}

for (const failure of ['blank', 'unsupported', 'conflict', 'corrupt', 'unavailable', 'quota'] as const) {
  test(`Save As New preserves exact draft and originals on ${failure}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const root = await prepare(page, 'en', 'dark', 'characters')
    await root.locator('.plan-list .plan-entry-name').filter({ hasText: /^Fixture Alpha$/ }).click()
    await renamePlan(root, 'en', 'Dirty original')
    await page.evaluate(async failure => {
      const path = '/src/lib/loadouts/draft.svelte.ts', { loadoutDrafts } = await import(/* @vite-ignore */ path)
      const fixture = (window as unknown as { planSaveFixture: { failRead: boolean; failWrite: boolean } }).planSaveFixture
      // The name transaction filters blank input. Inject a malformed draft
      // to keep testing the writer's independent rejection and rollback.
      if (failure === 'blank') loadoutDrafts.characters.plan.name = ' '
      if (failure === 'unsupported') loadoutDrafts.characters.plan.pilot = { skills: [] }
      if (failure === 'conflict') { const data = JSON.parse(localStorage.getItem('newfitlab.gui.loadouts.v1')!); data.revision++; localStorage.setItem('newfitlab.gui.loadouts.v1', JSON.stringify(data)) }
      if (failure === 'corrupt') localStorage.setItem('newfitlab.gui.loadouts.v1', '{')
      fixture.failRead = failure === 'unavailable'; fixture.failWrite = failure === 'quota'
    }, failure)
    const before = await state(page, 'characters')
    const more = root.getByRole('button', { name: t('en', 'loadouts.moreActions'), exact: true })
    await more.click(); await root.getByRole('menuitem', { name: t('en', 'loadouts.saveAsNew'), exact: true }).click()
    const feedback = failure === 'blank' || failure === 'unsupported' ? 'loadouts.saveAsNewInvalid' : failure === 'conflict' ? 'loadouts.conflict' : 'loadouts.storageFailed'
    await expect(root.locator('.plan-editor .plan-action-status')).toContainText(t('en', feedback))
    await expect(more).toBeFocused()
    const after = await state(page, 'characters')
    for (const k of ['plan', 'baseline', 'revision', 'dirty', 'raw']) expect(after[k]).toEqual(before[k])
    independent(before, after); expect(after.calls.writes - before.calls.writes).toBe(failure === 'quota' ? 1 : 0)
    await expect(root.locator('.plan-editor')).not.toContainText(/Synthetic|quota failure|denied read/)
  })
}

test('Save As New is available for an unsaved draft but cannot run for a busy or hidden owner', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  const root = await prepare(page, 'en', 'dark', 'characters')
  await root.getByRole('button', { name: t('en', 'loadouts.new'), exact: true }).click()
  const name = root.getByRole('textbox', { name: t('en', 'loadouts.name'), exact: true })
  await name.fill('Independent unsaved')
  await name.press('Enter')
  const before = await state(page, 'characters'), more = root.getByRole('button', { name: t('en', 'loadouts.moreActions'), exact: true })
  await more.click(); await expect(root.getByRole('menuitem', { name: t('en', 'loadouts.discardUnsaved'), exact: true })).toBeVisible()
  await page.evaluate(async () => { const path = '/src/lib/loadouts/draft.svelte.ts'; (await import(/* @vite-ignore */ path)).loadoutDrafts.characters.busy = true })
  await expect(more).toBeDisabled(); await expect(root.locator('.plan-actions-menu')).not.toBeVisible()
  await page.evaluate(async () => { const path = '/src/lib/loadouts/draft.svelte.ts'; (await import(/* @vite-ignore */ path)).loadoutDrafts.characters.busy = false })
  await more.click(); await page.locator('#skills-tab').click(); await expect(root.locator('.plan-actions-menu')).not.toBeVisible()
  expect((await state(page, 'characters')).raw).toBe(before.raw)
  await page.locator('#plans-tab').click(); await more.click()
  await root.getByRole('menuitem', { name: t('en', 'loadouts.saveAsNew'), exact: true }).click()
  await expect(root.locator('.plan-name-row h2')).toHaveText('Independent unsaved · 副本')
  const after = await state(page, 'characters')
  expect(after.plan.id).not.toBe(before.plan.id); expect(after.dirty).toBe(false)
  expect(JSON.parse(after.raw).plans.some((plan: { id: string }) => plan.id === before.plan.id)).toBe(false)
  independent(before, after)
})

test('native sandboxed Save As New survives normal exit and a fresh runtime on the same isolated GUI root', async ({ baseURL }, info) => {
  test.skip(info.project.name !== 'new')
  const directory = mkdtempSync(join(tmpdir(), 'newfitlab-plan-save-new-native-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined &&
    !['ELECTRON_RUN_AS_NODE', 'FITLAB_ENGINE_DLL', 'FITLAB_MARKET_CONSENT'].includes(entry[0])))
  env.FITLAB_DEV_URL = baseURL!; env.FITLAB_GUI_DATA_ROOT = directory; env.FITLAB_ENGINE_EXECUTABLE = '__unavailable_save_new_synthetic_engine__'
  let saved: Awaited<ReturnType<typeof state>>
  await runOwnedElectron(() => _electron.launch({ args: ['.'], env }), async (app, root) => {
    const page = await app.firstWindow()
    await page.waitForURL(url => url.origin === new URL(baseURL!).origin)
    // Public renderer observation, not an undocumented preferences API or proof
    // of every Electron setting. Desktop security configuration is unchanged.
    expect(await page.evaluate(() => ({ nodeRequire: typeof Reflect.get(window, 'require'), nodeProcess: typeof Reflect.get(window, 'process') })))
      .toEqual({ nodeRequire: 'undefined', nodeProcess: 'undefined' })
    const panel = await prepare(page, 'en', 'dark', 'characters', baseURL! + '/#library', true)
    await panel.locator('.plan-list .plan-entry-name').filter({ hasText: /^Fixture Alpha$/ }).click()
    const before = await state(page, 'characters')
    await panel.getByRole('button', { name: t('en', 'loadouts.moreActions'), exact: true }).click()
    await panel.getByRole('menuitem', { name: t('en', 'loadouts.saveAsNew'), exact: true }).click()
    await expect(panel.locator('.plan-name-row h2')).toHaveText('Fixture Alpha · 副本')
    saved = await state(page, 'characters'); expect(saved.dirty).toBe(false)
    expect(JSON.parse(saved.raw).plans).toEqual([...plans, saved.plan]); independent(before, saved)
    const closed = app.waitForEvent('close'); await page.locator('.window-close').click(); await closed; await root.waitForExit()
    expect(root.exitCode).toBe(0)
  })
  await runOwnedElectron(() => _electron.launch({ args: ['.'], env }), async (app, root) => {
    const page = await app.firstWindow()
    await page.waitForURL(url => url.origin === new URL(baseURL!).origin)
    const panel = await prepare(page, 'en', 'dark', 'characters', baseURL! + '/#library', true)
    expect((await state(page, 'characters')).raw).toBe(saved.raw)
    await expect(panel.locator('.plan-list [data-plan-id="alpha"]')).toHaveAttribute('aria-pressed', 'true')
    await expect(panel.locator('.plan-name-row h2')).toHaveText(plans[0]!.name)
    await panel.locator('.plan-list').getByText(saved.plan.name, { exact: true }).click()
    const reopened = await state(page, 'characters')
    expect(reopened.plan).toEqual(saved.plan); expect(reopened.baseline).toBe(JSON.stringify(saved.plan)); expect(reopened.dirty).toBe(false)
    const closed = app.waitForEvent('close'); await page.locator('.window-close').click(); await closed; await root.waitForExit()
    expect(root.exitCode).toBe(0)
  })
})
