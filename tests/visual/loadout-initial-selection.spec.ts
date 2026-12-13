import { expect, test, type Page } from '@playwright/test'
import { LOADOUT_KEY, type LoadoutLibrary, type LoadoutPlan } from '../../src/lib/loadouts/model'
import { t } from '../../src/lib/i18n/keyed/messages'
import { renamePlan } from '../helpers/plan-name'
import { DRAFT_KEY, metadata } from '../../src/lib/workbench/drafts'
import fixture from '../../reference/fixture.json' with { type: 'json' }

// Nonpersonal local plans. Type IDs are retained public identities, not benefits
// or a claim that the disconnected catalog admits these items.
const library: LoadoutLibrary = { version: 1, revision: 7, plans: [
  { id: 'alpha', name: 'Alpha', items: [{ typeId: 19540, kind: 'implant', slot: 1 }] },
  { id: 'beta', name: 'Beta', items: [{ typeId: 9950, kind: 'booster', slot: 1 }] },
  { id: 'gamma', name: 'Gamma', items: [] },
], versions: { alpha: { created: 3, changed: 5 } } }
type Mode = 'saved' | 'empty' | 'missing' | 'corrupt' | 'unavailable'
interface Retained { plan: LoadoutPlan | null; baseline: string; revision: number | null; busy?: boolean }
async function setup(page: Page, theme: string, mode: Mode = 'saved', retained?: Retained) {
  const sample = fixture.fits[0]!
  await page.addInitScript(({ key, library, theme, mode, draftKey, fitDraft }) => {
    localStorage.setItem('fitlab-language', 'en'); localStorage.setItem('fitlab.theme', theme)
    // Opening the existing sample retains its metadata. Seed those same bytes
    // so the test can compare storage before and after fitting entry.
    localStorage.setItem(draftKey, JSON.stringify(fitDraft))
    if (mode !== 'missing') {
      const initial = mode === 'empty' ? { version: library.version, revision: library.revision, plans: [] } : library
      localStorage.setItem(key, mode === 'corrupt' ? '{damaged fixture' : JSON.stringify(initial))
    }
    const get = Storage.prototype.getItem, set = Storage.prototype.setItem
    ;(window as unknown as { entryWrites: string[] }).entryWrites = []
    Storage.prototype.getItem = function (name) {
      if (mode === 'unavailable' && name === key) throw new Error('Synthetic read denial')
      return get.call(this, name)
    }
    Storage.prototype.setItem = function (name, value) {
      if (name === key) (window as unknown as { entryWrites: string[] }).entryWrites.push(value)
      return set.call(this, name, value)
    }
  }, { key: LOADOUT_KEY, library, theme, mode, draftKey: DRAFT_KEY, fitDraft: { fitId: sample.id, ...metadata(sample) } })
  await page.route('https://images.evetech.net/**', route => route.abort())
  await page.goto('/#library')
  await page.evaluate(async retained => {
    const storePath = '/src/lib/workbench/store.svelte.ts', draftsPath = '/src/lib/loadouts/draft.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ storePath)
    const { loadoutDrafts } = await import(/* @vite-ignore */ draftsPath)
    // Negative-only UI bridge: every metadata/admission/computation call fails
    // or is explicitly unavailable. Never synthetic Host success.
    workbench.catalogClient = {
      source: 'unavailable', search: async () => ({ source: 'unavailable', items: [], unavailable: 'Synthetic disconnected catalog' }),
      type: async () => ({ status: 'unavailable', reason: 'Synthetic disconnected catalog' }),
      rack: async () => ({ status: 'unavailable', reason: 'Synthetic disconnected catalog' }),
      charges: async () => ({ status: 'unavailable', reason: 'Synthetic disconnected catalog' }),
      requirements: async () => ({ status: 'unavailable', reason: 'Synthetic disconnected catalog' }),
      loadout: async () => ({ status: 'unavailable', reason: 'Synthetic disconnected catalog' }),
    }
    ;(window as unknown as { entryEvaluations: number }).entryEvaluations = 0
    workbench.engineClient = { evaluateFit: async () => {
      (window as unknown as { entryEvaluations: number }).entryEvaluations++
      throw new Error('Synthetic disconnected evaluation')
    } }
    if (retained) {
      const draft = loadoutDrafts.fitting
      draft.plan = structuredClone(retained.plan); draft.baseline = retained.baseline
      draft.baseRevision = retained.revision; draft.busy = retained.busy ?? false
    }
  }, retained)
  // Settle the initial disconnected evaluation before measuring entry effects.
  await expect.poll(() => page.evaluate(() => (window as unknown as { entryEvaluations: number }).entryEvaluations)).toBe(1)
}
async function state(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    const counters = window as unknown as { entryWrites: string[]; entryEvaluations: number }
    return JSON.parse(JSON.stringify({ snapshot: workbench.snapshot(), past: workbench.past, future: workbench.future,
      dirty: workbench.dirty, storage: { ...localStorage }, writes: counters.entryWrites, evaluations: counters.entryEvaluations }))
  })
}
async function fitting(page: Page, busy = false) {
  await page.locator('.library-row').first().click()
  const anchor = page.locator('#implant-config')
  const dialog = page.locator('.loadout-dialog')
  await anchor.click()
  if (busy) {
    // The editor still mounts with the workbench. The picker correctly refuses
    // to open while this retained editor owns an operation.
    await expect(dialog.locator('.loadout-plans')).toHaveAttribute('aria-busy', 'true')
    await expect(anchor).toHaveAttribute('aria-expanded', 'false')
    return dialog
  }
  await page.locator('#plan-picker .loadout-manage').click()
  await expect(dialog).toBeVisible()
  return dialog
}
async function drafts(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/loadouts/draft.svelte.ts', { loadoutDrafts } = await import(/* @vite-ignore */ path)
    return Object.fromEntries((['fitting', 'characters'] as const).map(key => {
      const draft = loadoutDrafts[key]
      return [key, JSON.parse(JSON.stringify({ plan: draft.plan, baseline: draft.baseline,
        revision: draft.baseRevision, sourceVersion: draft.sourceVersion, dirty: draft.dirty, busy: draft.busy }))]
    }))
  })
}
test('installed plan Details owns the slot, not the ship or a replacement draft', async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'Current GUI only')
  await setup(page, 'dark')
  // Metadata only; no selected-item parameter response exists in this fixture.
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    workbench.catalogClient = { ...workbench.catalogClient, type: async (typeId: number) => ({
      status: 'available', value: { typeId, name: 'Sample', englishName: 'Sample', groupId: 1, path: [] },
    }) }
  })
  const dialog = await fitting(page)
  const origin = dialog.locator('[data-installed-type="19540"] [role="button"]')
  const before = await state(page), previous = await drafts(page)
  const panel = dialog.locator('#info-window')
  const filter = dialog.locator('.plan-browser-filter button')
  const details = dialog.getByRole('menuitem', { name: t('en', 'slots.showInfo'), exact: true })
  await origin.click()
  await expect(filter).toContainText(t('en', 'loadouts.slot', { slot: 1 }))
  await expect(panel).toHaveCount(0)
  await filter.click()
  await origin.press('Enter')
  await expect(filter).toContainText(t('en', 'loadouts.slot', { slot: 1 }))
  await expect(panel).toHaveCount(0)
  await origin.click({ button: 'right' })
  await expect(details).toBeFocused()
  await expect(panel).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(origin).toBeFocused()
  await origin.press('Shift+F10')
  await expect(details).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('#info-window')).toHaveCount(1)
  await expect(panel.locator('[data-plan-slot="implant:1"]')).toContainText(t('en', 'itemInfo.snapshotPlanUnavailable'))
  await expect(panel.locator('[data-info-tab="computed"]')).toHaveCount(0)
  await expect(panel.locator('#info-title')).not.toHaveAttribute('href')
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(origin).toBeFocused()
  expect(await drafts(page)).toEqual(previous)
  expect(await state(page)).toEqual(before)
  await origin.click({ button: 'right' })
  await details.click()
  await expect(panel).toBeVisible()
  await dialog.locator('.plan-list button').filter({ hasText: 'Beta' }).click()
  await expect(panel).toHaveCount(0)
  await dialog.locator('[data-installed-type="9950"] [role="button"]').click({ button: 'right' })
  await details.click()
  await expect(panel.locator('[data-plan-slot="booster:1"]')).toBeVisible()
  await panel.locator('#info-close').click()
  expect(await state(page)).toEqual(before)
})

for (const theme of ['dark', 'light']) {
  test(`${theme}: first saved plan is cloned and pressed in both entry surfaces, without applying or saving`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Current GUI only, not reference capture')
    await setup(page, theme)
    const before = await state(page)
    await page.locator('header a[href="#characters"]').click(); await page.locator('#plans-tab').click()
    const characters = page.locator('#plans-panel .connected-plans')
    await expect(characters.locator('.plan-list button[aria-pressed="true"] .plan-entry-name')).toHaveText('Alpha')
    await expect(characters.locator('.plan-name-row h2')).toHaveText('Alpha')
    await expect(characters.locator('[data-installed-type="19540"]')).toHaveCount(1)
    await page.locator('header a[href="#library"]').click()
    const dialog = await fitting(page)
    await expect(dialog.locator('.plan-list button[aria-pressed="true"] .plan-entry-name')).toHaveText('Alpha')
    await expect(dialog.locator('.plan-name-row h2')).toHaveText('Alpha')
    expect((await drafts(page)).fitting).toMatchObject({
      plan: library.plans[0], baseline: JSON.stringify(library.plans[0]),
      revision: 7, sourceVersion: library.versions!.alpha, dirty: false,
    })
    await expect(page.locator('#implant-config .pilot-name')).toHaveText(t('en', 'workbenchTitle.noPlan'))
    await expect(page.locator('#plan-picker .loadout-clear')).toHaveAttribute('aria-checked', 'true')
    await expect(page.locator('#plan-picker [data-plan-id="alpha"]')).toHaveAttribute('aria-checked', 'false')
    expect(await state(page)).toEqual(before)
    expect(await page.evaluate(async () => {
      const path = '/src/lib/loadouts/draft.svelte.ts', { loadoutDrafts: d } = await import(/* @vite-ignore */ path)
      return d.characters.plan !== d.fitting.plan && d.characters.plan!.items !== d.fitting.plan!.items && d.characters.plan!.items[0] !== d.fitting.plan!.items[0]
    })).toBe(true)
    await dialog.locator('.plan-library input').fill('Beta')
    await dialog.locator('.plan-list button').click()
    await expect(dialog.locator('.plan-list button[aria-pressed="true"] .plan-entry-name')).toHaveText('Beta')
    await expect(dialog.locator('.plan-name-row h2')).toHaveText('Beta')
    await renamePlan(dialog, 'en', 'Independent draft edit')
    expect((await drafts(page)).characters.plan).toEqual(library.plans[0])
    expect(await state(page)).toEqual(before)
    expect(JSON.parse((await state(page)).storage[LOADOUT_KEY])).toEqual(library)
  })
  for (const mode of ['empty', 'missing', 'corrupt', 'unavailable'] as const) {
    test(`${theme}: ${mode} initial library never invents a selected plan or mutates the fit`, async ({ page }, info) => {
      test.skip(info.project.name !== 'new')
      await setup(page, theme, mode)
      const before = await state(page), dialog = await fitting(page)
      await expect(dialog.locator('.plan-list button')).toHaveCount(0)
      await expect(dialog.locator('.plan-name-row')).toHaveCount(0)
      await expect(dialog.locator('.plan-editor').getByRole('button', { name: t('en', 'loadouts.createPlan'), exact: true })).toBeVisible()
      if (mode === 'corrupt' || mode === 'unavailable') await expect(dialog.locator('.plan-library [role="alert"]')).toHaveText(t('en', mode === 'corrupt' ? 'loadouts.libraryCorrupt' : 'loadouts.libraryUnavailable'))
      else await expect(dialog.locator('.plan-library [role="alert"]')).toHaveCount(0)
      expect((await drafts(page)).fitting.plan).toBeNull()
      expect((await drafts(page)).characters.plan).toBeNull()
      expect(await state(page)).toEqual(before)
    })
  }
  const beta = library.plans[1]!
  const retainedCases: Array<{ label: string; seed: Retained; expected: LoadoutPlan | null; revision: number | null; dirty: boolean }> = [
    { label: 'clean Beta ID', seed: { plan: beta, baseline: JSON.stringify(beta), revision: 2 }, expected: beta, revision: 7, dirty: false },
    { label: 'clean Beta reconciles newer content', seed: { plan: { ...beta, name: 'Old Beta' }, baseline: JSON.stringify({ ...beta, name: 'Old Beta' }), revision: 2 }, expected: beta, revision: 7, dirty: false },
    { label: 'dirty Beta', seed: { plan: { ...beta, name: 'Dirty Beta' }, baseline: JSON.stringify(beta), revision: 2 }, expected: { ...beta, name: 'Dirty Beta' }, revision: 2, dirty: true },
    { label: 'removed clean selection', seed: { plan: { id: 'gone', name: 'Gone', items: [] }, baseline: JSON.stringify({ id: 'gone', name: 'Gone', items: [] }), revision: 2 }, expected: null, revision: null, dirty: false },
    { label: 'busy empty editor', seed: { plan: null, baseline: '', revision: 2, busy: true }, expected: null, revision: 2, dirty: false },
    { label: 'busy selected editor', seed: { plan: beta, baseline: JSON.stringify(beta), revision: 2, busy: true }, expected: beta, revision: 2, dirty: false },
  ]
  for (const entry of retainedCases) test(`${theme}: initial read preserves ${entry.label} instead of defaulting`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    await setup(page, theme, 'saved', entry.seed)
    const before = await state(page), dialog = await fitting(page, entry.seed.busy)
    const draft = (await drafts(page)).fitting
    expect(draft).toMatchObject({ plan: entry.expected, revision: entry.revision, dirty: entry.dirty, busy: entry.seed.busy ?? false })
    if (entry.expected) {
      await expect(dialog.locator('.plan-list button[aria-pressed="true"] .plan-entry-name')).toHaveText('Beta')
      await expect(dialog.locator('.plan-name-row h2')).toHaveText(entry.expected.name)
    } else {
      await expect(dialog.locator('.plan-list button[aria-pressed="true"]')).toHaveCount(0)
      await expect(dialog.locator('.plan-name-row')).toHaveCount(0)
    }
    expect(await state(page)).toEqual(before)
  })
  test(`${theme}: later successful refresh does not turn an initially empty Characters editor into an initial selection`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    await setup(page, theme, 'empty')
    await page.evaluate(({ key, library }) => localStorage.setItem(key, JSON.stringify(library)), { key: LOADOUT_KEY, library })
    const before = await state(page)
    await page.locator('header a[href="#characters"]').click(); await page.locator('#plans-tab').click()
    await expect(page.locator('#plans-panel .connected-plans .plan-list button')).toHaveCount(3)
    await expect(page.locator('#plans-panel .connected-plans .plan-list button[aria-pressed="true"]')).toHaveCount(0)
    expect((await drafts(page)).characters.plan).toBeNull()
    expect(await state(page)).toEqual(before)
  })
}
