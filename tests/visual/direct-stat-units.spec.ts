import { expect, test, type Page } from '@playwright/test'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { officialName } from '../../src/lib/catalog/localization'
import { t } from '../../src/lib/i18n/keyed/messages'
import samples from '../../src/lib/workbench/direct-stat-units.fixture.json' with { type: 'json' }

// Presentation-only synthetic numbers, using an authenticated projection of official metadata.
// Real pinned-Host numeric/scale acceptance is direct-stat-units.integration.ts.
const hull = { typeId: 587, name: 'Synthetic hull', englishName: 'Synthetic hull', groupId: 25, path: [],
  attributes: Object.fromEntries(samples.samples.map(sample => [sample.id, 999999])),
  attributeInfo: Object.fromEntries(samples.samples.map(sample => [sample.id, { name: sample.name,
    displayName: {}, unitId: sample.unitId, unit: { displayName: sample.unitNames } }])) }
const stats = Object.fromEntries(samples.samples.map((sample, index) => [sample.key, index === 7 || index === 8 ? 0 : 1234.5 + index]))
async function install(page: Page) {
  await page.evaluate(async ({ hull, stats }) => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const probe = window as unknown as { unitCalls: { catalog: number; evaluate: number } }
    probe.unitCalls = { catalog: 0, evaluate: 0 }
    workbench.catalogClient = { source: 'engine', search: async () => ({ items: [], source: 'engine' }),
      type: async () => { probe.unitCalls.catalog++; return { status: 'available', value: hull } },
      charges: async () => ({ status: 'available', value: [] }), rack: async () => ({ status: 'available', value: 'high' }),
      requirements: async () => ({ status: 'available', value: [] }) }
    workbench.engineClient = { evaluateFit: async () => { probe.unitCalls.evaluate++; return { items: {}, stats, issues: [] } } }
  }, { hull, stats })
  await expect(page.locator('[data-stat="hp.shield"]')).toHaveAttribute('data-unit', /.+/)
}
async function unchanged(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const storage = { ...localStorage }; delete storage['fitlab-language']
    return JSON.stringify({ snapshot: workbench.snapshot(), past: workbench.past, future: workbench.future,
      result: workbench.evaluation, calls: (window as unknown as { unitCalls: unknown }).unitCalls, storage })
  })
}
async function locale(page: Page, value: Language) {
  await page.evaluate(async value => {
    const path = '/src/lib/settings/language.svelte.ts'
    const { language } = await import(/* @vite-ignore */ path); language.set(value)
  }, value)
  await expect(page.locator('html')).toHaveAttribute('lang', value)
}
test.beforeEach(async ({}, info) => { test.skip(info.project.name !== 'new', 'GUI-only synthetic presentation controls') })
for (const language of Object.keys(languages) as Language[]) for (const theme of ['dark', 'light']) {
  test(`direct units ${language}/${theme}: whole labels, final values, real zero and locale-only updates`, async ({ page }) => {
    await page.addInitScript(({ language, theme }) => {
      localStorage.setItem('fitlab-language', language); localStorage.setItem('fitlab.theme', theme)
    }, { language, theme })
    await page.goto('/#fitting'); await install(page)
    for (const selected of [language, language === 'en' ? 'ru' : 'en', language] as Language[]) {
      const before = await unchanged(page)
      await locale(page, selected)
      for (const sample of samples.samples) {
        const output = page.locator(`[data-stat="${sample.key}"]`), unit = officialName(sample.unitNames, selected)!
        await expect(output).toHaveText(t(selected, 'fit.value', { value: new Intl.NumberFormat(selected).format(stats[sample.key]!), unit }))
        await expect(output).toHaveAttribute('data-value', String(stats[sample.key]))
        await expect(output).toHaveAttribute('data-unit', unit)
        expect(await output.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
      }
      expect(await unchanged(page)).toBe(before)
    }
  })
}
test('direct units boundaries: absent/empty/fallback metadata never changes numbers; unsupported and nonfinite stay unavailable', async ({ page }) => {
  await page.goto('/#fitting'); await install(page); await locale(page, 'ru')
  for (const mode of ['missing', 'wrong-name', 'wrong-unit', 'wrong-hull', 'english', 'empty']) {
    await page.evaluate(async ({ hull, mode }) => {
      const path = '/src/lib/workbench/store.svelte.ts'
      const { workbench } = await import(/* @vite-ignore */ path)
      const item = { ...hull, typeId: mode === 'wrong-hull' ? 588 : 587,
        attributeInfo: mode === 'missing' ? undefined : Object.fromEntries(Object.entries(hull.attributeInfo).map(([id, info]) => [id, {
          ...info, name: mode === 'wrong-name' ? 'wrong' : info.name, unitId: mode === 'wrong-unit' ? -1 : info.unitId,
          unit: { displayName: mode === 'english' ? { en: info.unit.displayName.en } : mode === 'empty' ? { en: '' } : info.unit.displayName },
        }])) }
      workbench.catalogClient = { ...workbench.catalogClient, source: 'engine', type: async () => ({ status: 'available', value: item }) }
    }, { hull, mode })
    for (const sample of samples.samples) {
      const output = page.locator(`[data-stat="${sample.key}"]`), number = new Intl.NumberFormat('ru').format(stats[sample.key]!)
      const unit = mode === 'english' ? sample.unitNames.en : mode === 'empty' ? '' : undefined
      await expect(output).toHaveText(unit === undefined ? number : t('ru', 'fit.value', { value: number, unit }))
      await expect(output).toHaveAttribute('data-value', String(stats[sample.key]))
      if (unit === undefined) await expect(output).not.toHaveAttribute('data-unit')
      else await expect(output).toHaveAttribute('data-unit', unit)
    }
  }
  for (const mode of ['missing', 'unsupported', 'nonfinite']) {
    await install(page)
    await page.evaluate(async ({ stats, mode }) => {
      const path = '/src/lib/workbench/store.svelte.ts'
      const { workbench } = await import(/* @vite-ignore */ path)
      workbench.engineClient = { evaluateFit: async () => ({ items: { ship: { 48: 130 } }, issues: [],
        stats: mode === 'missing' ? {} : mode === 'nonfinite' ? Object.fromEntries(Object.keys(stats).map(key => [key, Infinity])) : stats,
        unsupported: mode === 'unsupported' ? Object.keys(stats) : [] }) }
    }, { stats, mode })
    for (const sample of samples.samples) await expect(page.locator(`[data-stat="${sample.key}"]`)).toHaveText(t('ru', 'fit.unavailable'))
  }
})

test('direct units stale client: a late old metadata reply cannot label the current result', async ({ page }) => {
  await page.goto('/#fitting'); await install(page); await locale(page, 'en')
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const probe = window as unknown as { releaseOldUnits?: (value: unknown) => void; oldUnitsRequested: boolean }
    probe.oldUnitsRequested = false
    workbench.catalogClient = { ...workbench.catalogClient, type: () => {
      probe.oldUnitsRequested = true
      return new Promise(resolve => { probe.releaseOldUnits = resolve as (value: unknown) => void })
    } }
  })
  await expect.poll(() => page.evaluate(() => (window as unknown as { oldUnitsRequested: boolean }).oldUnitsRequested)).toBe(true)
  for (const sample of samples.samples) await expect(page.locator(`[data-stat="${sample.key}"]`)).not.toHaveAttribute('data-unit')
  await page.evaluate(async hull => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    workbench.catalogClient = { ...workbench.catalogClient, type: async () => ({ status: 'available', value: {
      ...hull, attributeInfo: Object.fromEntries(Object.entries(hull.attributeInfo).map(([id, info]) => [id,
        { ...info, unit: { displayName: { en: 'Synthetic current whole unit ' + id } } }])) } }) }
  }, hull)
  for (const sample of samples.samples) await expect(page.locator(`[data-stat="${sample.key}"]`)).toHaveAttribute('data-unit', 'Synthetic current whole unit ' + sample.id)
  const before = await unchanged(page)
  await page.evaluate(hull => (window as unknown as { releaseOldUnits: (value: unknown) => void }).releaseOldUnits({ status: 'available', value: hull }), hull)
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  for (const sample of samples.samples) await expect(page.locator(`[data-stat="${sample.key}"]`)).toHaveAttribute('data-unit', 'Synthetic current whole unit ' + sample.id)
  expect(await unchanged(page)).toBe(before)
})
