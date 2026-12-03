import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { fixtureElectron as _electron } from '../helpers/fixture-electron'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { t } from '../../src/lib/i18n/keyed/messages'
import { LOADOUT_KEY, type LoadoutPlan } from '../../src/lib/loadouts/model'
import { PLAN_LAYOUT_KEY } from '../../src/lib/loadouts/layout'
import { cleanupActiveOwnedElectron, runOwnedElectron } from '../helpers/owned-electron'

test.afterEach(cleanupActiveOwnedElectron)

const original: LoadoutPlan = { id: 'synthetic-original', name: 'Fixture Alpha',
  pilot: { name: 'Synthetic Alpha snapshot', profile: { defaultLevel: 5, levels: { 3300: 3, 3301: 0 } } }, items: [
  { typeId: 19540, kind: 'implant', slot: 1 }, { typeId: 9950, kind: 'booster', slot: 1 },
] }
type Surface = 'fitting' | 'characters'
// Isolated public-ID UI fixtures, not accepted engine replies or real saves.
async function prepare(page: Page, locale: Language, theme: string, surface: Surface,
  { url = '/#library', reload = false, folder = false } = {}) {
  const plans = [original, { id: 'synthetic-collision', name: original.name + t(locale, 'library.copySuffix'), items: [] }]
  await page.addInitScript(({ locale, theme, key, plans, layoutKey, folder }) => {
    localStorage.setItem('fitlab-language', locale); localStorage.setItem('fitlab.theme', theme)
    localStorage.setItem(key, JSON.stringify({ version: 1, revision: 7, plans }))
    if (folder) localStorage.setItem(layoutKey, JSON.stringify({
      version: 1, revision: 3, folders: ['Fleet/Synthetic'], assignments: [{ planId: plans[0].id, path: 'Fleet/Synthetic' }],
    }))
  }, { locale, theme, key: LOADOUT_KEY, plans, layoutKey: PLAN_LAYOUT_KEY, folder })
  await page.route('https://images.evetech.net/**', route => route.abort())
  await page.goto(url)
  if (reload) await page.reload()
  await page.evaluate(async ({ key, layoutKey }) => {
    const storePath = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ storePath)
    const calls = { writes: 0, apply: 0, evaluate: 0 }
    Object.assign(window, { copyFixtureCalls: calls })
    const set = Storage.prototype.setItem
    Storage.prototype.setItem = function(k, v) { if (k === key || k === layoutKey) calls.writes++; set.call(this, k, v) }
    workbench.catalogClient = { ...workbench.catalogClient,
      search: async () => { throw new Error('Explicit synthetic unavailable catalog') },
      loadout: async () => ({ status: 'unavailable', reason: 'Explicit synthetic unavailable catalog' }),
      type: async () => ({ status: 'unavailable', reason: 'Explicit synthetic unavailable catalog' }) }
    workbench.engineClient = { evaluateFit: async () => { calls.evaluate++; throw new Error('Synthetic unavailable engine') } }
    workbench.applyLoadout = async () => { calls.apply++; return false }
  }, { key: LOADOUT_KEY, layoutKey: PLAN_LAYOUT_KEY })
  if (surface === 'fitting') {
    await page.locator('.library-row').first().click(); await page.locator('#implant-config').click()
    await page.locator('#plan-picker .loadout-manage').click()
  } else { await page.locator('header a[href="#characters"]').click(); await page.locator('#plans-tab').click() }
  const root = page.locator(surface === 'fitting' ? '.loadout-dialog' : '#plans-panel .connected-plans')
  await expect(root).toBeVisible()
  await expect(root.locator('.plan-browser [role="alert"]')).toBeVisible()
  await page.evaluate(async surface => {
    const path = '/src/lib/loadouts/draft.svelte.ts'
    const { loadoutDrafts } = await import(/* @vite-ignore */ path)
    loadoutDrafts[surface === 'fitting' ? 'characters' : 'fitting'].plan = {
      id: 'other-owner', name: 'Independent other owner', items: [{ typeId: 42, kind: 'implant', slot: 1 }],
    }
  }, surface)
  return root
}
async function snapshot(page: Page, surface: Surface) {
  return page.evaluate(async ({ surface, key, layoutKey }) => {
    const path = '/src/lib/loadouts/draft.svelte.ts', storePath = '/src/lib/workbench/store.svelte.ts'
    const { loadoutDrafts } = await import(/* @vite-ignore */ path)
    const { workbench } = await import(/* @vite-ignore */ storePath)
    const owner = loadoutDrafts[surface], other = loadoutDrafts[surface === 'fitting' ? 'characters' : 'fitting']
    return JSON.parse(JSON.stringify({ plan: owner.plan, baseline: owner.baseline, baseRevision: owner.baseRevision,
      dirty: owner.dirty, busy: owner.busy, sourceVersion: owner.sourceVersion,
      other: { plan: other.plan, baseline: other.baseline, baseRevision: other.baseRevision, sourceVersion: other.sourceVersion },
      library: localStorage.getItem(key), layout: localStorage.getItem(layoutKey), fit: workbench.snapshot(), fitDirty: workbench.dirty,
      past: workbench.past, future: workbench.future,
      calls: (window as unknown as { copyFixtureCalls: object }).copyFixtureCalls })) as {
        plan: LoadoutPlan | null; baseline: string; baseRevision: number; dirty: boolean; busy: boolean;
        sourceVersion?: object; other: object; library: string; layout: string | null;
        fit: object; fitDirty: boolean; past: object[]; future: object[]; calls: object
      }
  }, { surface, key: LOADOUT_KEY, layoutKey: PLAN_LAYOUT_KEY })
}
function unchanged(before: Awaited<ReturnType<typeof snapshot>>, after: Awaited<ReturnType<typeof snapshot>>) {
  expect(after.library).toBe(before.library); expect(after.other).toEqual(before.other)
  expect(after.layout).toBe(before.layout); expect(after.fitDirty).toBe(before.fitDirty)
  expect(after.fit).toEqual(before.fit); expect(after.past).toEqual(before.past); expect(after.future).toEqual(before.future)
  expect(after.calls).toEqual(before.calls)
}

for (const locale of Object.keys(languages) as Language[]) for (const theme of ['dark', 'light']) for (const surface of ['fitting', 'characters'] as const) {
  test(`saved-plan Create Copy is unsaved and independent ${locale}/${theme}/${surface}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const root = await prepare(page, locale, theme, surface), editor = root.locator('.plan-editor')
    const row = root.locator('[data-plan-id="synthetic-original"]'), name = editor.getByRole('textbox', { name: t(locale, 'loadouts.name'), exact: true })
    const rename = editor.getByRole('button', { name: t(locale, 'loadouts.editName'), exact: true })
    const heading = editor.locator('.plan-name-row h2')
    await expect(row).toHaveAttribute('aria-pressed', 'true')
    await rename.press('Enter')
    await name.fill('Retained dirty draft')
    await name.press('Enter')
    const before = await snapshot(page, surface)
    await row.click({ button: 'right' })
    const menu = root.getByRole('menu', { name: t(locale, 'loadouts.savedActions'), exact: true })
    await menu.getByRole('menuitem', { name: t(locale, 'loadouts.createCopy'), exact: true }).click()
    await page.locator('.plan-confirm[open]').getByRole('button', { name: t(locale, 'workbenchTitle.cancel'), exact: true }).click()
    await expect(row).toBeFocused(); expect(await snapshot(page, surface)).toEqual(before)
    await row.press('Shift+F10'); await page.keyboard.press('Enter')
    await page.locator('.plan-confirm[open]').getByRole('button', { name: t(locale, 'characters.confirm'), exact: true }).click()
    await expect(heading).toHaveText(original.name + t(locale, 'library.copySuffix') + ' 2')
    await expect(rename).toBeFocused()
    await expect(name).toHaveCount(0)
    const first = await snapshot(page, surface)
    expect(first.plan?.id).not.toBe(original.id)
    expect(first.plan?.items).toEqual(original.items)
    expect(first.plan?.pilot).toEqual(original.pilot)
    expect(first.baseline).toBe(''); expect(first.baseRevision).toBe(7); expect(first.dirty).toBe(true)
    expect(first.sourceVersion).toBeUndefined()
    await expect(root.locator('.plan-list [aria-pressed="true"]')).toHaveCount(0)
    await expect(editor).toContainText(t(locale, 'loadouts.copyUnsaved')); unchanged(before, first)
    await row.press('ContextMenu'); await page.keyboard.press('Space')
    await page.locator('.plan-confirm[open]').getByRole('button', { name: t(locale, 'characters.confirm'), exact: true }).click()
    await expect(heading).toHaveText(original.name + t(locale, 'library.copySuffix') + ' 3')
    await expect(rename).toBeFocused()
    expect((await snapshot(page, surface)).plan?.id).not.toBe(first.plan?.id)
    await rename.press('Enter')
    await expect(name).toBeFocused()
    await name.fill('<b>{count} $&</b> independent edit')
    await name.press('Enter')
    await editor.getByRole('button', { name: t(locale, 'loadouts.remove', { typeId: 19540 }), exact: true }).click()
    const edited = await snapshot(page, surface)
    expect(edited.plan?.items).toEqual([original.items[1]]); unchanged(before, edited)
    expect(JSON.parse(edited.library).plans[0]).toEqual(original)
    await expect(row.locator('.plan-entry-name')).toHaveText(original.name)
  })
}

for (const theme of ['dark', 'light']) {
  test(`saved-plan context keyboard dismissal and measured token styles ${theme}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const root = await prepare(page, 'en', theme, 'fitting', { folder: true })
    const row = root.locator('[data-plan-id="synthetic-original"]')
    const menu = root.getByRole('menu', { name: t('en', 'loadouts.savedActions'), exact: true })
    await root.locator('details[data-folder-path="Fleet"] > summary').press('Enter')
    await root.locator('details[data-folder-path="Fleet/Synthetic"] > summary').press('Enter')
    const before = await snapshot(page, 'fitting')
    await row.press('Shift+F10'); await expect(row).toHaveAttribute('aria-expanded', 'true')
    const item = menu.getByRole('menuitem', { name: t('en', 'loadouts.createCopy'), exact: true })
    await expect(item).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(menu.getByRole('menuitem', { name: t('en', 'loadouts.clipboardCopy'), exact: true })).toBeFocused()
    await page.keyboard.press('ArrowUp')
    await expect(item).toBeFocused()
    await page.keyboard.press('End')
    await expect(menu.getByRole('menuitem', { name: t('en', 'loadouts.clipboardPaste'), exact: true })).toBeFocused()
    await page.keyboard.press('Home')
    await expect(item).toBeFocused()
    expect(await menu.evaluate(node => {
      const css = getComputedStyle(node), button = getComputedStyle(node.querySelector('button')!)
      const probe = document.createElement('span'); node.append(probe)
      probe.style.color = 'var(--text)'; probe.style.backgroundColor = 'var(--panel)'
      const tokens = getComputedStyle(probe), color = tokens.color, background = tokens.backgroundColor
      probe.remove()
      return { padding: css.padding, fontSize: css.fontSize, width: css.width, itemPadding: button.padding,
        itemFont: button.fontSize, tokenText: css.color === color, tokenPanel: css.backgroundColor === background,
        fits: node.getBoundingClientRect().left >= 0 && node.getBoundingClientRect().right <= innerWidth,
        overflow: node.scrollWidth > node.clientWidth }
    })).toEqual({ padding: '5px', fontSize: '12px', width: '240px', itemPadding: '9px', itemFont: '12px', tokenText: true, tokenPanel: true, fits: true, overflow: false })
    await page.keyboard.press('Escape'); await expect(menu).not.toBeVisible(); await expect(row).toBeFocused()
    await expect(root).toBeVisible(); expect(await snapshot(page, 'fitting')).toEqual(before)
    await root.locator('.plan-row-menu').evaluate(node => {
      window.addEventListener('keyup', event => {
        if (event.key === 'ContextMenu' && node.contains(event.target as Node)) {
          node.setAttribute('data-context-menu-keyup-canceled', String(event.defaultPrevented))
        }
      }, { once: true })
    })
    await row.press('ContextMenu')
    await expect(item).toBeFocused()
    await expect(menu).toHaveAttribute('data-context-menu-keyup-canceled', 'true')
    await page.keyboard.press('Tab'); await expect(menu).not.toBeVisible()
    await row.click({ button: 'right' })
    const search = root.getByRole('textbox', { name: t('en', 'characters.searchPlans'), exact: true })
    await search.click()
    await expect(menu).not.toBeVisible(); expect(await snapshot(page, 'fitting')).toEqual(before)
    await search.fill('Synthetic')
    await expect(row).toBeVisible()
    await row.press('Shift+F10')
    await item.press('Enter')
    const copied = await snapshot(page, 'fitting')
    expect(copied.plan?.name).toBe(original.name + t('en', 'library.copySuffix') + ' 2')
    unchanged(before, copied)
  })
}

for (const change of ['draft', 'replacement', 'baseline', 'busy', 'inactive', 'source', 'sourceVersion', 'corrupt', 'unavailable'] as const) {
  test(`saved-plan copy rejects stale consent or ${change} without writes`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const root = await prepare(page, 'en', 'dark', 'fitting')
    const row = root.locator('[data-plan-id="synthetic-original"]')
    await root.getByRole('button', { name: t('en', 'loadouts.editName'), exact: true }).press('Enter')
    const name = root.getByRole('textbox', { name: t('en', 'loadouts.name'), exact: true })
    await name.fill('Dirty before consent')
    await name.press('Enter')
    await row.press('Shift+F10'); await page.keyboard.press('Enter')
    await expect(page.locator('.plan-confirm[open]')).toBeVisible()
    await page.evaluate(async change => {
      const path = '/src/lib/loadouts/draft.svelte.ts'
      const { loadoutDrafts } = await import(/* @vite-ignore */ path)
      if (change === 'draft') loadoutDrafts.fitting.plan.name = 'Changed while consent open'
      else if (change === 'replacement') loadoutDrafts.fitting.plan = JSON.parse(JSON.stringify(loadoutDrafts.fitting.plan))
      else if (change === 'baseline') loadoutDrafts.fitting.baseline = 'Retired baseline'
      else if (change === 'busy') loadoutDrafts.fitting.busy = true
      else if (change === 'inactive') (document.querySelector('.loadout-dialog') as HTMLDialogElement).close()
      else if (change === 'unavailable') {
        const get = Storage.prototype.getItem
        Storage.prototype.getItem = function(k) { if (k === 'newfitlab.gui.loadouts.v1') throw new Error('Synthetic denied read'); return get.call(this, k) }
      } else if (change === 'corrupt') localStorage.setItem('newfitlab.gui.loadouts.v1', '{synthetic-corrupt')
      else {
        const data = JSON.parse(localStorage.getItem('newfitlab.gui.loadouts.v1')!)
        data.revision++
        if (change === 'sourceVersion') data.versions = { [data.plans[0].id]: { created: 7, changed: data.revision } }
        else data.plans[0].name = 'Changed source'
        localStorage.setItem('newfitlab.gui.loadouts.v1', JSON.stringify(data))
      }
    }, change)
    // The deliberately unavailable storage fixture is observed through UI only.
    if (change === 'unavailable') {
      await page.locator('.plan-confirm[open]').getByRole('button', { name: t('en', 'characters.confirm'), exact: true }).click()
      await expect(root.locator('.plan-library [role="alert"]')).toContainText(t('en', 'loadouts.libraryUnavailable'))
      await expect(root.locator('.plan-name-row h2')).toHaveText('Dirty before consent')
    } else {
      const before = await snapshot(page, 'fitting')
      await page.locator('.plan-confirm[open]').getByRole('button', { name: t('en', 'characters.confirm'), exact: true }).click()
      const after = await snapshot(page, 'fitting'); expect(after).toEqual(before)
      if (change === 'source' || change === 'sourceVersion') await expect(root.locator('.plan-editor .plan-action-status')).toHaveText(t('en', 'loadouts.conflict'))
      if (change === 'corrupt') await expect(root.locator('.plan-library [role="alert"]')).toContainText(t('en', 'loadouts.libraryCorrupt'))
    }
  })
}

test('busy saved-plan row cannot open a copy menu or alter selection', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  const root = await prepare(page, 'en', 'dark', 'characters')
  await page.evaluate(async () => {
    const path = '/src/lib/loadouts/draft.svelte.ts'; (await import(/* @vite-ignore */ path)).loadoutDrafts.characters.busy = true
  })
  const before = await snapshot(page, 'characters'), row = root.locator('[data-plan-id="synthetic-original"]')
  await expect(row).toBeDisabled()
  await row.dispatchEvent('contextmenu', { button: 2 })
  await expect(root.getByRole('menu', { name: t('en', 'loadouts.savedActions'), exact: true })).not.toBeVisible()
  expect(await snapshot(page, 'characters')).toEqual(before)
})

test('native sandboxed saved-row copy remains independent and unsaved after Cancel', async ({ baseURL }, info) => {
  test.skip(info.project.name !== 'new')
  const directory = mkdtempSync(join(tmpdir(), 'newfitlab-plan-copy-native-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined &&
    !['ELECTRON_RUN_AS_NODE', 'FITLAB_ENGINE_DLL', 'FITLAB_MARKET_CONSENT'].includes(entry[0])))
  env.FITLAB_DEV_URL = baseURL!; env.FITLAB_GUI_DATA_ROOT = directory
  env.FITLAB_ENGINE_EXECUTABLE = '__unavailable_plan_copy_synthetic_engine__'
  await runOwnedElectron(() => _electron.launch({ args: ['.'], env }), async app => {
    const page = await app.firstWindow()
    const root = await prepare(page, 'en', 'dark', 'characters', { url: baseURL! + '/#library', reload: true })
    const row = root.locator('[data-plan-id="synthetic-original"]')
    await row.press('Shift+F10'); await page.keyboard.press('Escape'); await expect(row).toBeFocused()
    const before = await snapshot(page, 'characters')
    await row.press('ContextMenu'); await page.keyboard.press('Enter')
    await expect(root.locator('.plan-name-row h2')).toHaveText(original.name + t('en', 'library.copySuffix') + ' 2')
    await expect(root.getByRole('button', { name: t('en', 'loadouts.editName'), exact: true })).toBeFocused()
    const copied = await snapshot(page, 'characters'); unchanged(before, copied)
    expect(copied.plan?.pilot).toEqual(original.pilot)
    expect(copied.baseline).toBe(''); expect(copied.dirty).toBe(true)
    await row.press('Shift+F10'); await page.keyboard.press('Enter')
    await page.locator('.plan-confirm[open]').getByRole('button', { name: t('en', 'workbenchTitle.cancel'), exact: true }).click()
    expect(await snapshot(page, 'characters')).toEqual(copied)
    await page.locator('.window-close').click()
    const quit = page.locator('#loadout-quit-dialog')
    await quit.locator('[data-loadout-quit-choice="cancel"]').click()
    await expect(quit).not.toBeVisible()
    expect(await snapshot(page, 'characters')).toEqual(copied)
    // Both synthetic drafts need consent before the native window can close.
    await page.locator('.window-close').click()
    await expect(quit).toContainText('Independent other owner')
    await quit.locator('[data-loadout-quit-choice="discard"]').click()
    await expect(quit).toContainText(copied.plan!.name)
    expect(await snapshot(page, 'characters')).toEqual(copied)
    const closed = app.waitForEvent('close')
    await quit.locator('[data-loadout-quit-choice="discard"]').click()
    await closed
  })
})
