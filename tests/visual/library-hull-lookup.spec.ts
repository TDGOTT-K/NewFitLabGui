import { expect, test, type Page } from '@playwright/test'
import fixture from '../../src/lib/catalog/official-test-fixture.json' with { type: 'json' }
import catalog from '../../src/lib/library/catalog.json' with { type: 'json' }

const hull = fixture.items.find(item => item.type.typeId === 587)!
const path = catalog.find(item => item.id === hull.type.typeId)!.path
const branchKey = JSON.stringify(path)

declare global {
  interface Window {
    libraryLookupTest: {
      calls: number
      succeed: boolean
      permanent: boolean
      release?: () => void
    }
  }
}

async function openLibrary(page: Page, theme: 'dark' | 'light', succeed: boolean, permanent = false) {
  await page.clock.install()
  await page.clock.pauseAt(new Date(Date.now() + 1000))
  await page.addInitScript(({ hull, path, theme, succeed, permanent }) => {
    localStorage.setItem('fitlab-language', 'zh-CN')
    localStorage.setItem('fitlab.theme', theme)
    localStorage.setItem('fitlab.examples.library-expanded', JSON.stringify(path.map((_, i) => JSON.stringify(path.slice(0, i + 1)))))
    window.libraryLookupTest = { calls: 0, succeed, permanent }
    const ok = (result: unknown) => ({ ok: true, result })
    // Public fixture through the actual HostCatalogAdapter, with failures injected
    // at catalog.type. This is a UI regression boundary, not live engine evidence.
    Object.assign(window, { fitlabEngine: {
      engineInfo: async () => ok({ schemaVersion: 'fit-eval-v1', engineVersion: 'library-retry-fixture',
        dataBuild: 3503375, dataSourceSha256: 'library-retry-fixture', unsupported: [],
        categories: [{ categoryId: hull.type.categoryId,
          groups: [{ groupId: hull.type.groupId, name: hull.groupName, published: true }] }] }),
      searchCatalog: async () => ok({ total: 0, offset: 0, types: [] }),
      catalogCharges: async () => ok({ total: 0, offset: 0, types: [] }),
      catalogType: async ({ typeId }: { typeId: number }) => {
        if (typeId !== hull.type.typeId) return { ok: false, error: { code: -32602, message: 'Outside public fixture' } }
        const state = window.libraryLookupTest
        state.calls++
        if (state.permanent) return ok({ type: { typeId } }) // Rejected by decodeTypeInfo.
        if (!state.succeed || state.calls === 1) return { ok: false, error: { code: 'ENGINE_TIMEOUT', message: 'Injected transient failure' } }
        await new Promise<void>(resolve => { state.release = resolve })
        return ok(hull)
      },
      evaluateFit: async () => ({ ok: false, error: { code: 'ENGINE_UNAVAILABLE', message: 'UI fixture only' } }),
    } })
  }, { hull, path, theme, succeed, permanent })
  await page.goto('/#library')
  await expect.poll(() => page.evaluate(() => window.libraryLookupTest.calls)).toBe(1)
}

const hullRow = (page: Page) => page.locator(`[data-library-filter="h:${hull.type.typeId}"]`)
const leaf = (page: Page) => page.getByRole('button', { name: '米玛塔尔 1', exact: true })
const calls = (page: Page) => page.evaluate(() => window.libraryLookupTest.calls)

for (const theme of ['dark', 'light'] as const) {
  test(`first catalog.type failure retries and displays the official hull name (${theme})`, async ({ page }) => {
    await openLibrary(page, theme, true)
    const expanded = await page.evaluate(() => localStorage.getItem('fitlab.examples.library-expanded'))
    await expect(hullRow(page).locator('span')).toHaveText('读取目录…')
    await expect(page.locator('.library-fit-identity > small').first()).toContainText('读取目录…')
    await page.clock.fastForward(500)
    await expect.poll(() => calls(page)).toBe(2)
    await expect(hullRow(page).locator('span')).toHaveText('读取目录…')
    await page.evaluate(() => window.libraryLookupTest.release!())
    await expect(hullRow(page).locator('span')).toHaveText(hull.type.names.zh!)
    await expect(page.locator('.library-fit-identity > small').first()).toContainText(hull.type.names.zh!)
    await hullRow(page).click()
    await expect(hullRow(page)).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.library-row')).toHaveCount(1)
    await page.locator('#library-search').fill(hull.type.names.en)
    await expect(page.locator('.library-row')).toHaveCount(1)
    await page.evaluate(async () => {
      const module = '/src/lib/settings/language.svelte.ts'
      const { language } = await import(/* @vite-ignore */ module)
      language.set('en')
    })
    await expect(hullRow(page).locator('span')).toHaveText(hull.type.names.en)
    await page.clock.fastForward(10000)
    expect(await calls(page)).toBe(2)
    expect(await page.evaluate(() => localStorage.getItem('fitlab.examples.library-expanded'))).toBe(expanded)
    await expect(page.locator('details[open]').filter({ has: hullRow(page) }).last()).toHaveAttribute('data-branch', branchKey)
  })
}

test('transient exhaustion stops at three attempts and re-expansion allows bounded recovery', async ({ page }) => {
  await openLibrary(page, 'dark', false)
  await page.clock.fastForward(500)
  await expect.poll(() => calls(page)).toBe(2)
  await expect(hullRow(page).locator('span')).toHaveText('读取目录…')
  await page.clock.fastForward(1000)
  await expect.poll(() => calls(page)).toBe(3)
  await expect(hullRow(page).locator('span')).toHaveText('物品 587 · 名称不可用')
  await page.clock.fastForward(60000)
  expect(await calls(page)).toBe(3)
  await page.evaluate(() => { window.libraryLookupTest.succeed = true })
  await leaf(page).click()
  await expect(hullRow(page)).not.toBeVisible()
  await leaf(page).click()
  await expect.poll(() => calls(page)).toBe(4)
  await expect(hullRow(page).locator('span')).toHaveText('读取目录…')
  await page.evaluate(() => window.libraryLookupTest.release!())
  await expect(hullRow(page).locator('span')).toHaveText(hull.type.names.zh!)
  await page.clock.fastForward(60000)
  expect(await calls(page)).toBe(4)
})

test('invalid catalog data stays unavailable without automatic retry or invented hull names', async ({ page }) => {
  await openLibrary(page, 'light', false, true)
  await expect(hullRow(page).locator('span')).toHaveText('物品 587 · 名称不可用')
  await page.clock.fastForward(60000)
  expect(await calls(page)).toBe(1)
  await expect(page.locator('.library-fit-identity > small').first()).toContainText('名称不可用')
})
