import { expect, test, type Page } from '@playwright/test'
import fixture from '../../src/lib/catalog/official-test-fixture.json' with { type: 'json' }
import { officialName } from '../../src/lib/catalog/localization'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { observeLibrarySetup } from '../helpers/plan-library-setup'

const librarySetups = new WeakMap<Page, ReturnType<typeof observeLibrarySetup>>()
test.afterEach(async ({ page }, info) => {
  const setup = librarySetups.get(page)
  if (!setup) return
  librarySetups.delete(page)
  try {
    await setup.retain(info.status !== info.expectedStatus, () => info.outputPath('official-catalog-library-setup.json'))
  } catch {
    console.warn('Official catalog Library setup diagnostic could not be retained')
  }
})

for (const theme of ['dark', 'light'] as const) test(`official catalog maps react in place without rewriting fitting/user data (${theme})`, async ({ page }, info) => {
  const setup = observeLibrarySetup(page, info.project.use.baseURL, 'officialCatalogInitComplete')
  librarySetups.set(page, setup)
  // Synthetic UI boundary only, using a public fixture revalidated against test:host.
  // All acceptance screenshots and mandatory engine tests use the actual reviewed Host.
  await page.addInitScript(({ fixture, theme }) => {
    localStorage.setItem('fitlab-language', 'zh-CN'); localStorage.setItem('fitlab.theme', theme)
    const ok = (result: unknown) => ({ ok: true, result })
    const categories = [...new Set(fixture.items.map(item => item.type.categoryId))].map(categoryId => ({ categoryId,
      groups: fixture.items.filter(item => item.type.categoryId === categoryId).map(item => ({ groupId: item.type.groupId,
        name: item.groupName, published: true })) }))
    Object.assign(window, { fitlabEngine: {
      engineInfo: async () => ok({ schemaVersion: 'fit-eval-v1', engineVersion: 'public-fixture-not-live',
        dataBuild: fixture.dataBuild, dataSourceSha256: fixture.dataSourceSha256, unsupported: [], categories }),
      searchCatalog: async (request: { query?: string; offset?: number }) => {
        const query = request.query?.toLowerCase() ?? ''
        const types = fixture.items.map(item => item.type).filter(item => Object.values(item.names).some(name => name?.toLowerCase().includes(query)))
        return ok({ total: types.length, offset: request.offset ?? 0, types })
      },
      catalogType: async ({ typeId }: { typeId: number }) => ok(fixture.items.find(item => item.type.typeId === typeId)),
      catalogCharges: async () => ok({ total: 1, offset: 0, types: [fixture.items.find(item => item.type.typeId === 12608)!.type] }),
      evaluateFit: async () => ({ ok: false, error: { code: 'ENGINE_UNAVAILABLE', message: 'UI fixture, not live calculations' } }),
    }, officialCatalogInitComplete: true })
  }, { fixture, theme })
  setup.startNavigation()
  const navigation = await page.goto('/#library')
  setup.waitForFirstRow(navigation?.status() ?? null)
  await page.locator('.library-row').first().click()
  setup.stop()
  librarySetups.delete(page)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    workbench.fit = { ...workbench.fit, name: '设置 {name} $&', characterName: '角色 {pilot} $1',
      notes: '界面语言 {notes} $&', tags: ['参考 {tag}', 'タグ'] }
    workbench.fitting.input.modules = [{ rack: 'high', index: 0, typeId: 2889, state: 'online', chargeTypeId: 12608 }]
    workbench.fitting.drones = [{ index: 0, typeId: 2456, count: 1, active: 0 }]
    workbench.fitting.cargo = [{ typeId: 34, count: 2 }]
  })
  await expect(page.locator('[data-fitted-type-id="2889"]')).toContainText('200mm自动加农炮 II')
  await page.locator('#search').fill('200mm')
  await page.locator('#tree [data-id="2889"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '查看信息', exact: true }).click()
  await expect(page.locator('#info-window h2')).toHaveText('200mm自动加农炮 II')
  const before = await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    return JSON.stringify({ snapshot: workbench.snapshot(), input: workbench.input, past: workbench.past, future: workbench.future })
  })
  const byId = new Map(fixture.items.map(item => [item.type.typeId, item]))
  for (const locale of Object.keys(languages) as Language[]) {
    await page.evaluate(async value => {
      const path = '/src/lib/settings/language.svelte.ts'
      const { language } = await import(/* @vite-ignore */ path)
      language.set(value)
    }, locale)
    await expect(page.locator('#info-window h2')).toHaveText(officialName(byId.get(2889)!.type.names, locale)!)
    await expect(page.locator('#tree [data-id="2889"] span')).toHaveText(officialName(byId.get(2889)!.type.names, locale)!)
    await expect(page.locator('[data-fitted-type-id="2889"]')).toContainText(officialName(byId.get(2889)!.type.names, locale)!)
    await expect(page.locator('[data-fitted-type-id="12608"]')).toHaveText(officialName(byId.get(12608)!.type.names, locale)!)
    for (const id of [2456, 34]) await expect(page.locator(`[data-type-id="${id}"] > span`)).toHaveText(officialName(byId.get(id)!.type.names, locale)!)
    await expect(page.locator('[data-attribute-id="6"] td').nth(0)).toHaveText(officialName(byId.get(2889)!.attributeInfo['6']!.displayName, locale)!)
    await expect(page.locator('[data-attribute-id="6"] td').nth(2)).toHaveText(officialName(byId.get(2889)!.attributeInfo['6']!.unit!.displayName, locale)!)
    await expect(page.locator('#info-title')).toHaveText([
      officialName(byId.get(2889)!.type.categoryNames, locale), officialName(byId.get(2889)!.type.groupNames, locale),
    ].join(' › '))
    await expect(page.locator('#editor-page h1')).toHaveText('设置 {name} $&')
    const after = await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts'
      const { workbench } = await import(/* @vite-ignore */ path)
      return JSON.stringify({ snapshot: workbench.snapshot(), input: workbench.input, past: workbench.past, future: workbench.future })
    })
    expect(after).toBe(before)
  }
  await page.keyboard.press('Escape')
  await page.locator('#search').fill('Abaddon Mandate')
  await expect(page.locator('#tree [data-id="94152"] span')).toHaveText('Abaddon Mandate of Faith SKIN')
})
