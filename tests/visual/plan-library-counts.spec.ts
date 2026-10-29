import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { t } from '../../src/lib/i18n/keyed/messages'

type Surface = 'characters' | 'fitting'
type CountEffects = { writes: number; search: number; type: number; planTypes: number; metadata: number; loadout: number; evaluations: number }
const key = 'newfitlab.gui.loadouts.v1'
// Declared synthetic local records, not canonical membership, slot admission,
// derived stats, bonuses, or successful Host results. Summaries need none of those.
const plans = [
  { id: 'count-empty', name: 'Empty opaque record', items: [] },
  { id: 'count-implant', name: 'Implant opaque record', items: [{ typeId: 19540, kind: 'implant', slot: 1 }] },
  { id: 'count-booster', name: 'Booster opaque record', items: [{ typeId: 9950, kind: 'booster', slot: 1 }] },
  { id: 'count-mixed', name: 'Opaque <b>{implants} $&</b> 植入体 · '.repeat(2), items: [
    { typeId: 19540, kind: 'implant', slot: 1 }, { typeId: 900001, kind: 'implant', slot: 2 },
    { typeId: 900002, kind: 'implant', slot: 3 }, { typeId: 9950, kind: 'booster', slot: 1 },
    { typeId: 900003, kind: 'booster', slot: 2 },
  ] },
]
const expected = [{ implants: 0, boosters: 0 }, { implants: 1, boosters: 0 },
  { implants: 0, boosters: 1 }, { implants: 3, boosters: 2 }]
const library = JSON.stringify({ version: 1, revision: 3, plans })

async function prepare(page: Page, surface: Surface, locale: Language, theme: string) {
  await page.addInitScript(({ key, library, locale, theme }) => {
    localStorage.setItem(key, library)
    localStorage.setItem('fitlab-language', locale)
    localStorage.setItem('fitlab.theme', theme)
    const effects = { writes: 0, search: 0, type: 0, planTypes: 0, metadata: 0, loadout: 0, evaluations: 0 }
    Object.assign(window, { countEffects: effects })
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (name, value) {
      if (this === localStorage && name === key) effects.writes++
      original.call(this, name, value)
    }
  }, { key, library, locale, theme })
  await page.goto('/#library')
  await page.locator('.library-row').first().click()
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
    await page.locator('header a[href="#characters"]').click()
    await page.locator('#plans-tab').click()
  } else await page.locator('#implant-config').click()
  const root = page.locator(surface === 'characters'
    ? '#plans-panel .connected-plans .loadout-plans' : '.loadout-dialog .loadout-plans')
  await expect(root.locator('.plan-list button')).toHaveCount(4)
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
    const root = await prepare(page, surface, locale, theme), rows = root.locator('.plan-list button')
    for (let index = 0; index < plans.length; index++) {
      await expect(rows.nth(index).locator('.plan-entry-name')).toHaveText(plans[index]!.name)
      await expect(rows.nth(index).locator('.plan-entry-counts')).toHaveText(t(locale, 'loadouts.itemCounts', expected[index]!))
    }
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
          const style = getComputedStyle(node), countStyle = getComputedStyle(count), nameStyle = getComputedStyle(name)
          const box = node.getBoundingClientRect(), countBox = count.getBoundingClientRect(), nameBox = name.getBoundingClientRect()
          return { display: style.display, padding: style.padding, align: style.alignItems, gap: style.columnGap,
            countFont: countStyle.fontSize, nameFont: nameStyle.fontSize, ellipsis: nameStyle.textOverflow,
            overflow: node.scrollWidth > node.clientWidth + 1,
            contained: countBox.right <= box.right && nameBox.right <= box.right && countBox.left >= box.left,
            nameVisible: nameBox.width > 0, countVisible: countBox.width > 0 }
        })).toEqual({ display: 'flex', padding: '5px 9px', align: 'center', gap: '14px', countFont: '10px',
          nameFont: '11px', ellipsis: 'ellipsis', overflow: false, contained: true, nameVisible: true, countVisible: true })
      }
    }
    const alternate = locale === 'en' ? 'fr' : 'en'
    await page.evaluate(async locale => {
      const path = '/src/lib/settings/language.svelte.ts'; (await import(/* @vite-ignore */ path)).language.set(locale)
    }, alternate)
    await expect(rows.last().locator('.plan-entry-counts')).toHaveText(t(alternate, 'loadouts.itemCounts', expected[3]!))
    await expect(rows.last().locator('.plan-entry-name')).toHaveText(plans[3]!.name)
    expect(await effects(page)).toEqual(before)
    const search = root.getByRole('textbox', { name: t(alternate, 'characters.searchPlans'), exact: true })
    await search.fill(t(alternate, 'loadouts.itemCounts', expected[0]!))
    await expect(rows).toHaveCount(0) // Summary text does not change name-only filtering.
    await search.fill(plans[3]!.name)
    await expect(rows).toHaveCount(1)
    await rows.first().click()
    await expect(rows.first()).toHaveAttribute('aria-pressed', 'true')
    const name = root.getByRole('textbox', { name: t(alternate, 'loadouts.name'), exact: true })
    await name.fill('Unsaved count fixture')
    await expect(rows.first().locator('.plan-entry-name')).toHaveText(plans[3]!.name)
    await expect(rows.first().locator('.plan-entry-counts')).toHaveText(t(alternate, 'loadouts.itemCounts', expected[3]!))
    await search.fill('')
    await rows.first().click()
    await page.locator('.plan-confirm[open]').getByRole('button', { name: t(alternate, 'workbenchTitle.cancel'), exact: true }).click()
    await expect(name).toHaveValue('Unsaved count fixture')
    expect(await page.evaluate(async surface => {
      const path = '/src/lib/loadouts/draft.svelte.ts'
      return (await import(/* @vite-ignore */ path)).loadoutDrafts[surface].plan.id
    }, surface)).toBe(plans[3]!.id)
    expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(library)
    expect(await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts'
      return JSON.stringify((await import(/* @vite-ignore */ path)).workbench.input)
    })).toBe(inputBefore)
    expect(await effects(page)).toMatchObject({ writes: 0, metadata: before.metadata, loadout: before.loadout,
      evaluations: before.evaluations })
  })
}

for (const theme of ['dark', 'light']) test(`local plan count frozen-public row CSS ${theme}`, async ({ page, context }, info) => {
  test.skip(info.project.name !== 'new')
  const source = readFileSync('D:/AI/GPT6/EVE-FitLab/loadout-manager.js', 'utf8')
  expect(createHash('sha256').update(source).digest('hex'))
    .toBe('f5c6f7dd32238bf6b475402fc299c3490873e80bc53bd881c35fd01eacbc81e2')
  expect(source).toContain("<small>脑插 '+p.implants.length+' · 药剂 '+p.boosters.length+'</small>")
  const css = readFileSync('D:/AI/GPT6/EVE-FitLab/style.css', 'utf8')
  const root = await prepare(page, 'fitting', 'zh-CN', theme)
  const row = root.locator('.plan-list button').last(), width = (await row.boundingBox())!.width
  const measure = (node: Element) => {
    const style = getComputedStyle(node), name = getComputedStyle(node.querySelector('span')!)
    const count = getComputedStyle(node.querySelector('small')!)
    return { padding: style.padding, align: style.alignItems, justify: style.justifyContent, gap: style.columnGap,
      nameFont: name.fontSize, countFont: count.fontSize, countColor: count.color,
      height: node.getBoundingClientRect().height }
  }
  const old = await context.newPage()
  try {
    // Isolated static CSS shell only, using the exact public row class ancestry
    // and a synthetic row. No old manager/storage/resizer/service executes.
    // The row width is measured from production, not a historical/golden size.
    await old.route('**/*', route => route.abort())
    await old.setContent('<div id="plan-library-body"><div class="plan-tree-children"><button class="plan-entry"><span></span><small></small></button></div></div>')
    await old.evaluate(({ css, width, theme, name, count }) => {
      const style = document.createElement('style'); style.textContent = css; document.head.append(style)
      document.body.classList.toggle('light', theme === 'light')
      const row = document.querySelector<HTMLElement>('.plan-entry')!
      row.style.width = `${width}px`; row.querySelector('span')!.textContent = name; row.querySelector('small')!.textContent = count
    }, { css, width, theme, name: plans[3]!.name, count: t('zh-CN', 'loadouts.itemCounts', expected[3]!) })
    expect(await row.evaluate(measure)).toEqual(await old.locator('.plan-entry').evaluate(measure))
  } finally { await old.close() }
})
