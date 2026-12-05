import { expect, test, type Page } from '@playwright/test'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { t } from '../../src/lib/i18n/keyed/messages'
import { observeLibrarySetup } from '../helpers/plan-library-setup'
import { renamePlan } from '../helpers/plan-name'
import { PLAN_LAYOUT_KEY } from '../../src/lib/loadouts/layout'

type Surface = 'characters' | 'fitting'
type CountEffects = { writes: number; search: number; type: number; planTypes: number; metadata: number; loadout: number; evaluations: number }
const key = 'newfitlab.gui.loadouts.v1'
// Declared synthetic local records, not canonical membership, slot admission,
// derived stats, bonuses, or successful Host results. Summaries need none of those.
const plans = [
  { id: 'count-empty', name: 'Empty opaque record', items: [] },
  { id: 'count-implant', name: 'Implant opaque record', items: [{ typeId: 19540, kind: 'implant', slot: 1 }] },
  { id: 'count-booster', name: 'Booster opaque record', items: [{ typeId: 9950, kind: 'booster', slot: 1 }] },
  { id: 'count-mixed', name: 'Opaque <b>{implants} $&</b> 植入体 · '.repeat(2).trimEnd(), items: [
    { typeId: 19540, kind: 'implant', slot: 1 }, { typeId: 900001, kind: 'implant', slot: 2 },
    { typeId: 900002, kind: 'implant', slot: 3 }, { typeId: 9950, kind: 'booster', slot: 1 },
    { typeId: 900003, kind: 'booster', slot: 2 },
  ] },
]
const expected = [{ implants: 0, boosters: 0 }, { implants: 1, boosters: 0 },
  { implants: 0, boosters: 1 }, { implants: 3, boosters: 2 }]
const library = JSON.stringify({ version: 1, revision: 3, plans })
const folder = 'Fleet/Support'
const layout = JSON.stringify({ version: 1, revision: 2, folders: [folder], assignments: [{ planId: 'count-mixed', path: folder }] })
const librarySetups = new WeakMap<Page, ReturnType<typeof observeLibrarySetup>>()

test.afterEach(async ({ page }, info) => {
  const setup = librarySetups.get(page)
  if (!setup) return
  librarySetups.delete(page)
  try {
    await setup.retain(info.status !== info.expectedStatus, () => info.outputPath('plan-library-counts-setup.json'))
  } catch {
    console.warn('Plan library counts setup diagnostic could not be retained')
  }
})

async function prepare(page: Page, surface: Surface, locale: Language, theme: string) {
  const setup = observeLibrarySetup(page, test.info().project.use.baseURL, 'planLibraryCountsInitComplete')
  librarySetups.set(page, setup)
  await page.addInitScript(({ key, library, layoutKey, layout, locale, theme }) => {
    localStorage.setItem(key, library)
    localStorage.setItem(layoutKey, layout)
    localStorage.setItem('fitlab-language', locale)
    localStorage.setItem('fitlab.theme', theme)
    const effects = { writes: 0, search: 0, type: 0, planTypes: 0, metadata: 0, loadout: 0, evaluations: 0 }
    Object.assign(window, { countEffects: effects })
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (name, value) {
      if (this === localStorage && (name === key || name === layoutKey)) effects.writes++
      original.call(this, name, value)
    }
    Object.assign(window, { planLibraryCountsInitComplete: true })
  }, { key, library, layoutKey: PLAN_LAYOUT_KEY, layout, locale, theme })
  setup.startNavigation()
  const navigation = await page.goto('/#library')
  setup.waitForFirstRow(navigation?.status() ?? null)
  await page.locator('.library-row').first().click()
  setup.stop()
  librarySetups.delete(page)
  await page.evaluate(async knownIds => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const effects = (window as unknown as { countEffects: CountEffects }).countEffects
    const unavailable = async () => {
      effects.metadata++; return { status: 'unavailable' as const, reason: 'synthetic-unavailable' }
    }
    workbench.catalogClient = {
      source: 'unavailable', search: async () => {
        effects.search++; return { source: 'unavailable', items: [], unavailable: 'synthetic-unavailable' }
      },
      type: async (id: number) => {
        effects.type++; if (knownIds.includes(id)) effects.planTypes++
        return { status: 'unavailable', reason: 'synthetic-unavailable' }
      },
      rack: unavailable, requirements: unavailable, charges: unavailable,
      loadout: async () => { effects.loadout++; return { status: 'unavailable', reason: 'synthetic-unavailable' } },
    }
    workbench.engineClient = { evaluateFit: async () => { effects.evaluations++; throw new Error('synthetic-unavailable') } }
  }, plans.flatMap(plan => plan.items.map(item => item.typeId)))
  if (surface === 'characters') {
    await page.getByRole('link', { name: t(locale, 'shell.characters'), exact: true }).click()
    await page.locator('#plans-tab').click()
  } else {
    await page.locator('#implant-config').click()
    await page.locator('#plan-picker .loadout-manage').click()
  }
  const root = page.locator(surface === 'characters'
    ? '#plans-panel .connected-plans .loadout-plans' : '.loadout-dialog .loadout-plans')
  await expect(root.locator('.plan-list [data-plan-id]')).toHaveCount(4)
  await root.locator('[data-folder-path="Fleet"] > summary').click()
  await root.locator(`[data-folder-path="${folder}"] > summary`).click()
  await expect(root.locator('.plan-browser [role="alert"]')).toBeVisible()
  if (surface === 'fitting') await expect(page.locator('#tree')).toHaveAttribute('aria-busy', 'false')
  expect(await page.locator('html').evaluate(node => node.classList.contains('light'))).toBe(theme === 'light')
  return root
}

const effects = (page: Page) => page.evaluate(() => ({
  ...(window as unknown as { countEffects: CountEffects }).countEffects,
}))

for (const locale of Object.keys(languages) as Language[]) for (const theme of ['dark', 'light']) {
  for (const surface of ['characters', 'fitting'] as const) test(`local plan counts ${surface}/${locale}/${theme}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const root = await prepare(page, surface, locale, theme), rows = root.locator('.plan-list [data-plan-id]')
    const mixed = root.locator('[data-plan-id="count-mixed"]')
    for (const [index, plan] of plans.entries()) {
      const row = root.locator(`[data-plan-id="${plan.id}"]`)
      await expect(row).toBeVisible()
      await expect(row.locator('.plan-entry-name')).toHaveText(plan.name)
      await expect(row.locator('.plan-entry-counts')).toHaveText(t(locale, 'loadouts.itemCounts', expected[index]!))
    }
    await expect(mixed.locator('.plan-entry-name')).toHaveAttribute('title', plans[3]!.name)
    await expect(rows.locator('b')).toHaveCount(0)
    const before = await effects(page)
    expect(before).toMatchObject({ planTypes: 0, loadout: 0, writes: 0 })
    // Existing fitting initialization/browser calls are recorded, not mistaken
    // for summary calls. No saved-record types/slots are requested before choice;
    // subsequent summary rerenders must not add any calls or writes.
    const inputBefore = await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts'
      return JSON.stringify((await import(/* @vite-ignore */ path)).workbench.input)
    })
    for (const viewport of [{ width: 1440, height: 900 }, { width: 1000, height: 720 }, { width: 420, height: 700 }]) {
      await page.setViewportSize(viewport)
      for (const row of await rows.all()) {
        expect(await row.evaluate(node => {
          const count = node.querySelector<HTMLElement>('.plan-entry-counts')!, name = node.querySelector<HTMLElement>('.plan-entry-name')!
          const nameStyle = getComputedStyle(name)
          const box = node.getBoundingClientRect(), countBox = count.getBoundingClientRect(), nameBox = name.getBoundingClientRect()
          return { ellipsis: nameStyle.textOverflow, overflow: node.scrollWidth > node.clientWidth + 1,
            contained: countBox.right <= box.right && nameBox.right <= box.right && countBox.left >= box.left,
            nameVisible: nameBox.width > 0, countVisible: countBox.width > 0 }
        })).toEqual({ ellipsis: 'ellipsis', overflow: false, contained: true, nameVisible: true, countVisible: true })
      }
    }
    const alternate = locale === 'en' ? 'fr' : 'en'
    await page.evaluate(async locale => {
      const path = '/src/lib/settings/language.svelte.ts'; (await import(/* @vite-ignore */ path)).language.set(locale)
    }, alternate)
    await expect(mixed.locator('.plan-entry-counts')).toHaveText(t(alternate, 'loadouts.itemCounts', expected[3]!))
    await expect(mixed.locator('.plan-entry-name')).toHaveText(plans[3]!.name)
    expect(await effects(page)).toEqual(before)
    const search = root.getByRole('textbox', { name: t(alternate, 'characters.searchPlans'), exact: true })
    await search.fill(t(alternate, 'loadouts.itemCounts', expected[0]!))
    await expect(rows).toHaveCount(0)
    await search.fill(folder.toUpperCase())
    await expect(rows).toHaveCount(1)
    await expect(mixed.locator('.plan-entry-counts')).toBeVisible()
    await search.fill(plans[3]!.name)
    await expect(rows).toHaveCount(1)
    await mixed.press('Enter')
    await expect(mixed).toHaveAttribute('aria-pressed', 'true')
    await renamePlan(root, alternate, 'Unsaved count fixture')
    await expect(mixed.locator('.plan-entry-name')).toHaveText(plans[3]!.name)
    await expect(mixed.locator('.plan-entry-counts')).toHaveText(t(alternate, 'loadouts.itemCounts', expected[3]!))
    await search.fill('')
    await root.locator('[data-plan-id="count-empty"]').click()
    await page.locator('.plan-confirm[open]').getByRole('button', { name: t(alternate, 'workbenchTitle.cancel'), exact: true }).click()
    await expect(root.locator('.plan-name-row h2')).toHaveText('Unsaved count fixture')
    expect(await page.evaluate(async surface => {
      const path = '/src/lib/loadouts/draft.svelte.ts'
      return (await import(/* @vite-ignore */ path)).loadoutDrafts[surface].plan.id
    }, surface)).toBe(plans[3]!.id)
    expect(await page.evaluate(keys => keys.map(key => localStorage.getItem(key)), [key, PLAN_LAYOUT_KEY])).toEqual([library, layout])
    expect(await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts'
      return JSON.stringify((await import(/* @vite-ignore */ path)).workbench.input)
    })).toBe(inputBefore)
    expect(await effects(page)).toMatchObject({ writes: 0, metadata: before.metadata, loadout: before.loadout,
      evaluations: before.evaluations })
  })
}
