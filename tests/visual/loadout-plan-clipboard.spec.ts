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
const payload = JSON.stringify({ format: 'fitlab-loadout', plan: { id: 'old-fixture', revision: 1,
  name: 'Fixture Alpha', folder: '', implants: [], boosters: [] } })
const saved = [
  { id: 'alpha', name: 'Fixture Alpha', items: [] },
  { id: 'collision', name: 'Fixture Alpha · 副本', items: [] },
]

// Public-name isolated empty/basic records only. Clipboard doubles and metadata
// below are explicitly synthetic; their labels do NOT prove Host/OS acceptance.
async function prepare(page: Page, locale: Language, theme: string, surface: Surface, url = '/#library', native = false) {
  await page.addInitScript(({ key, locale, theme, saved, payload, native }) => {
    localStorage.setItem(key, JSON.stringify({ version: 1, revision: 7, plans: saved }))
    localStorage.setItem('fitlab-language', locale); localStorage.setItem('fitlab.theme', theme)
    const state = { text: payload, reads: 0, writes: [] as string[], failRead: false, failWrite: false }
    Object.assign(window, { planClipboardFixture: state })
    if (!native) Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      readText: async () => { state.reads++; if (state.failRead) throw new Error('Synthetic denied clipboard'); return state.text },
      writeText: async (text: string) => { if (state.failWrite) throw new Error('Synthetic denied clipboard'); state.text = text; state.writes.push(text) },
    } })
  }, { key, locale, theme, saved, payload, native })
  await page.goto(url); if (native) await page.reload()
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    const calls = { metadata: [] as number[], writes: 0, apply: 0, evaluate: 0 }
    Object.assign(window, { planClipboardCalls: calls })
    const set = Storage.prototype.setItem
    Storage.prototype.setItem = function(k, v) { if (k === 'newfitlab.gui.loadouts.v1') calls.writes++; set.call(this, k, v) }
    workbench.catalogClient = { ...workbench.catalogClient, source: 'engine',
      search: async () => { throw new Error('Synthetic unavailable search') },
      type: async () => ({ status: 'unavailable', reason: 'Synthetic unavailable name' }),
      loadout: async (id: number) => { calls.metadata.push(id); return { status: 'unavailable', reason: 'Synthetic unavailable slot metadata' } },
    }
    workbench.engineClient = { evaluateFit: async () => { calls.evaluate++; throw new Error('Synthetic unavailable engine') } }
    workbench.applyLoadout = async () => { calls.apply++; return false }
  })
  if (surface === 'fitting') {
    await page.locator('.library-row').first().click()
    await page.locator('#implant-config').click()
    await page.locator('#plan-picker .loadout-manage').click()
  }
  else { await page.locator('header a[href="#characters"]').click(); await page.locator('#plans-tab').click() }
  const root = page.locator(surface === 'fitting' ? '.loadout-dialog' : '#plans-panel')
  await expect(root).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { planClipboardFixture: { reads: number } }).planClipboardFixture.reads)).toBe(0)
  await page.evaluate(async surface => {
    const path = '/src/lib/loadouts/draft.svelte.ts', { loadoutDrafts } = await import(/* @vite-ignore */ path)
    loadoutDrafts[surface === 'fitting' ? 'characters' : 'fitting'].plan = { id: 'other', name: 'Other independent owner', items: [] }
  }, surface)
  return root
}
async function state(page: Page, surface: Surface) {
  return page.evaluate(async surface => {
    const path = '/src/lib/loadouts/draft.svelte.ts', store = '/src/lib/workbench/store.svelte.ts'
    const { loadoutDrafts } = await import(/* @vite-ignore */ path), { workbench } = await import(/* @vite-ignore */ store)
    const owner = loadoutDrafts[surface], other = loadoutDrafts[surface === 'fitting' ? 'characters' : 'fitting']
    return JSON.parse(JSON.stringify({ plan: owner.plan, baseline: owner.baseline, revision: owner.baseRevision, dirty: owner.dirty,
      other: { plan: other.plan, baseline: other.baseline, revision: other.baseRevision }, library: localStorage.getItem('newfitlab.gui.loadouts.v1'),
      fit: workbench.snapshot(), past: workbench.past, future: workbench.future,
      calls: (window as unknown as { planClipboardCalls: object }).planClipboardCalls }))
  }, surface)
}
async function clipboardEvent(page: Page, selector: string, kind: 'copy' | 'paste', text = '') {
  return page.locator(selector).evaluate((node, { kind, text }) => {
    const data = new DataTransfer(); if (kind === 'paste') data.setData('text/plain', text)
    const event = new ClipboardEvent(kind, { clipboardData: data, bubbles: true, cancelable: true })
    node.dispatchEvent(event)
    return { prevented: event.defaultPrevented, text: data.getData('text/plain') }
  }, { kind, text })
}
function originalsUnchanged(before: Awaited<ReturnType<typeof state>>, after: Awaited<ReturnType<typeof state>>) {
  for (const key of ['other', 'library', 'fit', 'past', 'future', 'calls']) expect(after[key]).toEqual(before[key])
}

for (const locale of Object.keys(languages) as Language[]) for (const theme of ['dark', 'light']) for (const surface of ['fitting', 'characters'] as const) {
  test(`scoped synthetic plan clipboard unsaved Cancel and clone ${locale}/${theme}/${surface}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const root = await prepare(page, locale, theme, surface), row = root.locator('[data-plan-id="alpha"]')
    const heading = root.locator('.plan-name-row h2')
    const rename = root.getByRole('button', { name: t(locale, 'loadouts.editName'), exact: true })
    await row.click(); await renamePlan(root, locale, 'Dirty opaque <b>{count} $&</b>')
    const selector = surface === 'fitting' ? '.loadout-dialog .plan-paste' : '#plans-panel .plan-paste'
    const before = await state(page, surface)
    const copied = await clipboardEvent(page, selector, 'copy')
    expect(copied.prevented).toBe(true); expect(JSON.parse(copied.text).plan.name).toBe('Dirty opaque <b>{count} $&</b>')
    expect(await state(page, surface)).toEqual(before)
    expect((await clipboardEvent(page, selector, 'paste', payload)).prevented).toBe(true)
    await page.locator('.plan-confirm[open]').getByRole('button', { name: t(locale, 'workbenchTitle.cancel'), exact: true }).click()
    await expect(root.locator('.plan-paste')).toBeFocused(); expect(await state(page, surface)).toEqual(before)
    await clipboardEvent(page, selector, 'paste', payload)
    await page.locator('.plan-confirm[open]').getByRole('button', { name: t(locale, 'characters.confirm'), exact: true }).click()
    await expect(heading).toHaveText('Fixture Alpha · 副本 2'); await expect(rename).toBeFocused()
    const first = await state(page, surface)
    expect(first.baseline).toBe(''); expect(first.dirty).toBe(true); expect(first.revision).toBe(7)
    expect(first.plan.id).not.toBe('old-fixture'); expect(first.plan.id).not.toBe('alpha')
    originalsUnchanged(before, first)
    await expect(root.locator('.plan-list [aria-pressed="true"]')).toHaveCount(0)
    await expect(root.locator('.plan-action-status')).toHaveText(t(locale, 'loadouts.clipboardUnsaved'))
    await clipboardEvent(page, selector, 'paste', payload)
    await page.locator('.plan-confirm[open]').getByRole('button', { name: t(locale, 'characters.confirm'), exact: true }).click()
    await expect(heading).toHaveText('Fixture Alpha · 副本 3')
    expect((await state(page, surface)).plan.id).not.toBe(first.plan.id)
    await renamePlan(root, locale, 'Independent pasted edit')
    originalsUnchanged(before, await state(page, surface))
  })
}

for (const theme of ['dark', 'light']) {
  test(`saved-row clipboard menu source, keyboard, token geometry and failures ${theme}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const root = await prepare(page, 'en', theme, 'characters'), row = root.locator('[data-plan-id="alpha"]')
    await row.click(); await renamePlan(root, 'en', 'Dirty draft not saved row')
    const before = await state(page, 'characters')
    await row.press('Shift+F10')
    const menu = root.getByRole('menu', { name: t('en', 'loadouts.savedActions'), exact: true })
    const createCopy = menu.getByRole('menuitem', { name: t('en', 'loadouts.createCopy'), exact: true })
    const copy = menu.getByRole('menuitem', { name: t('en', 'loadouts.clipboardCopy'), exact: true })
    const paste = menu.getByRole('menuitem', { name: t('en', 'loadouts.clipboardPaste'), exact: true })
    await expect(createCopy).toBeFocused(); await page.keyboard.press('ArrowDown'); await expect(copy).toBeFocused()
    await page.keyboard.press('ArrowDown'); await expect(paste).toBeFocused()
    await page.keyboard.press('Home'); await expect(createCopy).toBeFocused(); await page.keyboard.press('End'); await expect(paste).toBeFocused()
    await page.keyboard.press('Escape'); await expect(menu).not.toBeVisible(); await expect(row).toBeFocused()
    await row.press('ContextMenu'); await copy.press('Enter')
    expect(await page.evaluate(() => JSON.parse((window as unknown as { planClipboardFixture: { text: string } }).planClipboardFixture.text).plan.name)).toBe('Fixture Alpha')
    expect(await state(page, 'characters')).toEqual(before); await expect(row).toBeFocused()
    await row.click({ button: 'right' })
    expect(await menu.evaluate(node => {
      const style = getComputedStyle(node), item = getComputedStyle(node.querySelector('button')!)
      const probe = document.createElement('span'); probe.style.color = 'var(--text)'; probe.style.backgroundColor = 'var(--panel)'; node.append(probe)
      const tokens = getComputedStyle(probe), tokenText = style.color === tokens.color, tokenPanel = style.backgroundColor === tokens.backgroundColor
      probe.remove()
      return { width: style.width, padding: style.padding, font: style.fontSize, itemPadding: item.padding,
        tokenText, tokenPanel,
        overflow: node.scrollWidth > node.clientWidth, fits: node.getBoundingClientRect().left >= 0 && node.getBoundingClientRect().right <= innerWidth }
    })).toEqual({ width: '240px', padding: '5px', font: '12px', itemPadding: '9px', tokenText: true, tokenPanel: true, overflow: false, fits: true })
    await page.keyboard.press('Tab'); await expect(menu).not.toBeVisible()
    await page.evaluate(() => { const f = (window as unknown as { planClipboardFixture: { failWrite: boolean } }).planClipboardFixture; f.failWrite = true })
    await row.press('ContextMenu'); await copy.press('Enter')
    await expect(root.locator('.plan-action-status')).toHaveText(t('en', 'loadouts.clipboardWriteFailed'))
    await expect(row).toBeFocused()
    await page.evaluate(() => { const f = (window as unknown as { planClipboardFixture: { failRead: boolean } }).planClipboardFixture; f.failRead = true })
    await row.press('ContextMenu'); await paste.press('Enter')
    await expect(root.locator('.plan-action-status')).toHaveText(t('en', 'loadouts.clipboardReadFailed'))
    await expect(row).toBeFocused()
    expect(await state(page, 'characters')).toEqual(before)
  })
}

test('plan clipboard preserves editable, hidden, modal, missing-data and busy event scope', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  const root = await prepare(page, 'en', 'dark', 'characters')
  await root.locator('[data-plan-id="alpha"]').click()
  const before = await state(page, 'characters')
  await root.getByRole('button', { name: t('en', 'loadouts.editName'), exact: true }).click()
  for (const selector of ['#plans-panel .plan-library input', '#plans-panel .plan-name-input']) {
    expect((await clipboardEvent(page, selector, 'copy')).prevented).toBe(false)
    expect((await clipboardEvent(page, selector, 'paste', payload)).prevented).toBe(false)
  }
  await root.locator('.plan-name-input').press('Escape')
  expect(await root.locator('.plan-paste').evaluate(node => {
    const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true })
    return node.dispatchEvent(event)
  })).toBe(true)
  await root.locator('.plan-library').evaluate(node => { const editable = document.createElement('div'); editable.contentEditable = 'true'; editable.className = 'synthetic-editable'; node.append(editable) })
  expect((await clipboardEvent(page, '.synthetic-editable', 'paste', payload)).prevented).toBe(false)
  await page.evaluate(async () => { const path = '/src/lib/loadouts/draft.svelte.ts'; (await import(/* @vite-ignore */ path)).loadoutDrafts.characters.busy = true })
  expect((await clipboardEvent(page, '#plans-panel .plan-paste', 'paste', payload)).prevented).toBe(false)
  await page.evaluate(async () => { const path = '/src/lib/loadouts/draft.svelte.ts'; (await import(/* @vite-ignore */ path)).loadoutDrafts.characters.busy = false })
  await page.locator('#skills-tab').click()
  expect((await clipboardEvent(page, '#plans-panel .plan-paste', 'copy')).prevented).toBe(false)
  await page.locator('#plans-tab').click()
  await renamePlan(root, 'en', 'Dirty consent owner')
  await clipboardEvent(page, '#plans-panel .plan-paste', 'paste', payload)
  await expect(page.locator('.plan-confirm[open]')).toBeVisible()
  expect((await clipboardEvent(page, '#plans-panel .plan-paste', 'copy')).prevented).toBe(false)
  await page.locator('.plan-confirm[open]').getByRole('button', { name: t('en', 'workbenchTitle.cancel'), exact: true }).click()
  originalsUnchanged(before, await state(page, 'characters'))
})

for (const scenario of ['invalid', 'unknown', 'effects-empty', 'effects-selected', 'unavailable', 'mismatch', 'basic-available'] as const) {
  test(`plan clipboard strict metadata/representation ${scenario}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const root = await prepare(page, 'en', 'dark', 'characters'), before = await state(page, 'characters')
    const plan: Record<string, unknown> = { name: 'Synthetic nonempty', implants: [{ typeId: 19540, slot: 1 }], boosters: [] }
    if (scenario === 'unknown') plan.pilot = { skills: [] }
    if (scenario.startsWith('effects-')) { plan.implants = []; plan.boosters = [{ typeId: 9950, slot: 1, enabledSideEffects: scenario === 'effects-empty' ? [] : [9] }] }
    if (scenario === 'basic-available' || scenario === 'mismatch') await page.evaluate(async scenario => {
      const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
      // Fictional slot projection only; NOT real metadata/engine admission proof.
      workbench.catalogClient = { ...workbench.catalogClient, loadout: async () => ({ status: 'available', value: { kind: 'implant', slot: scenario === 'mismatch' ? 2 : 1 } }) }
    }, scenario)
    const text = scenario === 'invalid' ? '{' : JSON.stringify({ format: 'fitlab-loadout', plan })
    await clipboardEvent(page, '#plans-panel .plan-paste', 'paste', text)
    if (scenario === 'basic-available') {
      await expect(root.locator('.plan-name-row h2')).toHaveText('Synthetic nonempty · 副本')
      expect((await state(page, 'characters')).plan.items).toEqual([{ typeId: 19540, kind: 'implant', slot: 1 }])
    } else {
      await expect(root.locator('.plan-action-status')).toHaveText(t('en', scenario === 'invalid' || scenario === 'mismatch' ? 'loadouts.clipboardInvalid' : 'loadouts.clipboardUnavailable'))
      const after = await state(page, 'characters'); expect(after.plan).toEqual(before.plan); expect(after.library).toEqual(before.library)
      for (const key of ['other', 'fit', 'past', 'future']) expect(after[key]).toEqual(before[key])
      for (const key of ['writes', 'apply', 'evaluate']) expect(after.calls[key]).toEqual(before.calls[key])
    }
  })
}

for (const stale of ['draft', 'baseline', 'busy', 'hidden', 'adapter', 'unmount'] as const) {
  test(`late clipboard read cannot replace ${stale} owner`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const root = await prepare(page, 'en', 'dark', 'characters')
    await root.locator('[data-plan-id="alpha"]').click()
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText: () => new Promise<string>(resolve => { Object.assign(window, { releasePlanClipboard: resolve }) }) } })
    })
    await root.locator('.plan-paste').click()
    await page.evaluate(async stale => {
      const path = '/src/lib/loadouts/draft.svelte.ts', store = '/src/lib/workbench/store.svelte.ts'
      const { loadoutDrafts } = await import(/* @vite-ignore */ path), { workbench } = await import(/* @vite-ignore */ store)
      if (stale === 'draft') loadoutDrafts.characters.plan.name = 'Changed before read completion'
      if (stale === 'baseline') loadoutDrafts.characters.baseline = 'Retired'
      if (stale === 'busy') loadoutDrafts.characters.busy = true
      if (stale === 'hidden') document.getElementById('plans-panel')!.hidden = true
      if (stale === 'adapter') workbench.catalogClient = { ...workbench.catalogClient }
      if (stale === 'unmount') location.hash = '#library'
    }, stale)
    const before = await state(page, 'characters')
    await page.evaluate(text => { (window as unknown as { releasePlanClipboard(text: string): void }).releasePlanClipboard(text) }, payload)
    expect(await state(page, 'characters')).toEqual(before)
  })
}

test('metadata arriving after an owner replacement cannot create a draft or ask consent', async ({ page }) => {
  const root = await prepare(page, 'en', 'dark', 'characters')
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    let release!: () => void
    const pending = new Promise<void>(resolve => { release = resolve })
    Object.assign(window, { releasePlanMetadata: release })
    workbench.catalogClient = { ...workbench.catalogClient, loadout: async () => {
      Object.assign(window, { planMetadataRequested: true })
      await pending
      return { status: 'available', value: { kind: 'implant', slot: 1 } }
    } }
  })
  const raw = JSON.stringify({ format: 'fitlab-loadout', plan: { name: 'Late metadata',
    implants: [{ typeId: 19540, slot: 1 }], boosters: [] } })
  await clipboardEvent(page, '#plans-panel .plan-paste', 'paste', raw)
  await expect.poll(() => page.evaluate(() => Reflect.get(window, 'planMetadataRequested'))).toBe(true)
  await root.locator('[data-plan-id="collision"]').click()
  await expect(root.locator('.plan-name-row h2')).toHaveText('Fixture Alpha · 副本')
  const before = await state(page, 'characters')
  await page.evaluate(() => Reflect.get(window, 'releasePlanMetadata')())
  await expect(root.locator('.plan-paste')).toBeEnabled()
  await expect(page.locator('.plan-confirm[open]')).toHaveCount(0)
  expect(await state(page, 'characters')).toEqual(before)
})

for (const change of ['draft', 'baseline', 'revision'] as const) {
  test(`plan paste confirmation belongs to exact ${change}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const root = await prepare(page, 'en', 'dark', 'characters')
    await root.locator('[data-plan-id="alpha"]').click()
    await renamePlan(root, 'en', 'Dirty consent owner')
    await clipboardEvent(page, '#plans-panel .plan-paste', 'paste', payload)
    await expect(page.locator('.plan-confirm[open]')).toBeVisible()
    await page.evaluate(async change => {
      const path = '/src/lib/loadouts/draft.svelte.ts', { loadoutDrafts } = await import(/* @vite-ignore */ path)
      if (change === 'draft') loadoutDrafts.characters.plan.name = 'Changed during consent'
      if (change === 'baseline') loadoutDrafts.characters.baseline = 'Retired baseline'
      if (change === 'revision') loadoutDrafts.characters.baseRevision++
    }, change)
    const before = await state(page, 'characters')
    await page.locator('.plan-confirm[open]').getByRole('button', { name: t('en', 'characters.confirm'), exact: true }).click()
    expect(await state(page, 'characters')).toEqual(before)
  })
}

test('native sandboxed system clipboard keyboard Copy/Paste creates only an unsaved draft', async ({ baseURL }, info) => {
  test.skip(info.project.name !== 'new')
  const directory = mkdtempSync(join(tmpdir(), 'newfitlab-plan-clipboard-native-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined &&
    !['ELECTRON_RUN_AS_NODE', 'FITLAB_ENGINE_DLL', 'FITLAB_MARKET_CONSENT'].includes(entry[0])))
  env.FITLAB_DEV_URL = baseURL!; env.FITLAB_GUI_DATA_ROOT = directory
  env.FITLAB_ENGINE_EXECUTABLE = '__unavailable_plan_clipboard_synthetic_engine__'
  // Run only in an authorized isolated native test desktop. Never read a user's
  // prior clipboard; seed exclusively this public synthetic payload.
  await runOwnedElectron(() => _electron.launch({ args: ['.'], env }), async app => {
    const page = await app.firstWindow(), root = await prepare(page, 'en', 'dark', 'characters', baseURL! + '/#library', true)
    await app.evaluate(({ clipboard }, text) => clipboard.writeText(text), payload)
    const before = await state(page, 'characters')
    await root.locator('.plan-paste').focus(); await page.keyboard.press('Control+V')
    await expect(root.locator('.plan-name-row h2')).toHaveText('Fixture Alpha · 副本 2')
    await expect(root.getByRole('button', { name: t('en', 'loadouts.editName'), exact: true })).toBeFocused()
    await root.locator('.plan-paste').focus(); await page.keyboard.press('Control+C')
    const exported = await app.evaluate(({ clipboard }) => clipboard.readText())
    expect(JSON.parse(exported).plan.name).toBe('Fixture Alpha · 副本 2')
    const after = await state(page, 'characters'); originalsUnchanged(before, after)
    expect(after.baseline).toBe(''); expect(after.dirty).toBe(true)
    const quit = page.locator('#loadout-quit-dialog')
    await page.locator('.window-close').click()
    await quit.locator('[data-loadout-quit-choice="cancel"]').click()
    await expect(quit).not.toBeVisible()
    expect(await state(page, 'characters')).toEqual(after)
    // Both synthetic drafts require consent before Electron can quit normally.
    const discard = quit.locator('[data-loadout-quit-choice="discard"]')
    await page.locator('.window-close').click()
    await expect(quit).toContainText('Other independent owner')
    await discard.click()
    await expect(quit).toContainText('Fixture Alpha · 副本 2')
    expect(await state(page, 'characters')).toEqual(after)
    await Promise.all([app.waitForEvent('close'), discard.click()])
  })
})
