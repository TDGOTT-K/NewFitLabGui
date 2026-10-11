import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

interface SearchRequest { query?: string; prefix?: boolean; offset?: number; limit?: number }
const fixture = JSON.parse(readFileSync('reference/fixture.json', 'utf8')) as { fits: { shipId: number }[] }

declare global {
  interface Window {
    catalogTest: {
      calls: SearchRequest[]
      settled: string[]
      hold(key: string): void
      release(key: string): void
      failNextPage: boolean
      total: number
      inconsistentNextPage: boolean
    }
  }
}

async function calls(page: Page) {
  return page.evaluate(() => window.catalogTest.calls.filter(request => request.query))
}

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'new', 'Interactive catalog search only')
  // Synthetic paginated bridge using the non-personal reference hull identity.
  await page.addInitScript(shipId => {
    const holds = new Set<string>(), releases = new Map<string, () => void>()
    window.catalogTest = {
      calls: [], settled: [], failNextPage: false, total: 3, inconsistentNextPage: false,
      hold: key => { holds.add(key) },
      release: key => { releases.get(key)!(); releases.delete(key); holds.delete(key) },
    }
    Object.assign(window, { fitlabEngine: {
      engineInfo: async () => ({ ok: true, result: { schemaVersion: 'fit-eval-v1', engineVersion: 'fake-search-test',
        dataBuild: 3503375, dataSourceSha256: 'fake-search-test', unsupported: [],
        categories: [{ categoryId: 6, groups: [{ groupId: 25, name: 'Frigate', published: true }] }] } }),
      searchCatalog: async (request: SearchRequest) => {
        const controls = window.catalogTest, offset = request.offset ?? 0, key = `${request.query}:${offset}`
        controls.calls.push(request)
        if (holds.has(key)) await new Promise<void>(resolve => { releases.set(key, resolve) })
        controls.settled.push(key)
        if (offset && controls.failNextPage) {
          controls.failNextPage = false
          return { ok: false, error: { code: 'ENGINE_TIMEOUT', message: 'Fake page failure' } }
        }
        return { ok: true, result: { total: request.query ? controls.total + (offset && controls.inconsistentNextPage ? 1 : 0) : 0, offset, types: request.query ? [{
          typeId: shipId + offset, name: `${request.query} item ${offset}`, categoryId: 6, groupId: 25, published: true,
        }] : [] } }
      },
      catalogCharges: async ({ offset = 0 }: { offset?: number }) => ({ ok: true, result: { total: 3, offset, types: [{
        typeId: shipId + offset, name: offset === 1 ? 'Hail S' : 'Other charge', categoryId: 6, groupId: 25, published: true,
      }] } }),
      catalogType: async ({ typeId }: { typeId: number }) => ({ ok: true, result: { type: { typeId, name: 'Rifter',
        categoryId: 6, groupId: 25, published: true }, groupName: 'Frigate', rack: null, attributes: {}, requiredSkills: [] } }),
      evaluateFit: async () => ({ ok: false, error: { code: 'ENGINE_UNAVAILABLE', message: 'Fake catalog only' } }),
    } })
  }, fixture.fits[0].shipId)
  await page.goto('/#library')
  await page.locator('.library-row').first().click()
  await expect(page.locator('#count')).toHaveText('0 件')
})

test('five quick keystrokes debounce to one query and only load subsequent pages on demand', async ({ page }) => {
  await page.locator('#search').pressSequentially('rifte', { delay: 20 })
  await expect(page.locator('#tree .item')).toHaveText('rifte item 0')
  await expect(page.locator('#count')).toHaveText('3 件')
  expect(await calls(page)).toEqual([{ query: 'rifte', prefix: false, limit: 500, offset: 0 }])
  await page.getByRole('button', { name: '加载更多物品', exact: true }).click()
  await expect(page.locator('#tree .item')).toHaveCount(2)
  await expect(page.locator('#count')).toHaveText('3 件')
  await page.getByRole('button', { name: '加载更多物品', exact: true }).click()
  await expect(page.locator('#tree .item')).toHaveCount(3)
  await expect(page.locator('#count')).toHaveText('3 件')
  await expect(page.locator('.load-more')).toHaveCount(0)
  const requests = await calls(page)
  expect(requests.map(request => request.offset)).toEqual([0, 1, 2])
  expect(new Set(requests.filter(request => request.offset! > 0).map(request => request.query)).size).toBeLessThanOrEqual(1)
})

test('an old in-flight first page finishes but is not shown or paged after the latest query starts', async ({ page }) => {
  await page.evaluate(() => window.catalogTest.hold('old:0'))
  await page.locator('#search').fill('old')
  await expect.poll(() => calls(page)).toHaveLength(1)
  await page.locator('#search').fill('latest')
  await expect(page.locator('#tree .item')).toHaveText('latest item 0')
  await page.evaluate(() => window.catalogTest.release('old:0'))
  await expect.poll(() => page.evaluate(() => window.catalogTest.settled)).toContain('old:0')
  await expect(page.locator('#tree .item')).toHaveText('latest item 0')
  expect((await calls(page)).map(request => [request.query, request.offset])).toEqual([['old', 0], ['latest', 0]])
})

test('superseding a pending load-more page never appends stale items or requests its next offset', async ({ page }) => {
  await page.locator('#search').fill('old')
  await expect(page.locator('#tree .item')).toHaveText('old item 0')
  await page.evaluate(() => window.catalogTest.hold('old:1'))
  await page.locator('.load-more').click()
  await expect(page.locator('.load-more')).toBeDisabled()
  await page.locator('#search').fill('latest')
  await expect(page.locator('#tree .item')).toHaveText('latest item 0')
  await page.evaluate(() => window.catalogTest.release('old:1'))
  await expect.poll(() => page.evaluate(() => window.catalogTest.settled)).toContain('old:1')
  await expect(page.locator('#tree .item')).toHaveText('latest item 0')
  await expect(page.locator('.load-more')).toBeEnabled()
  expect((await calls(page)).map(request => [request.query, request.offset])).toEqual([['old', 0], ['old', 1], ['latest', 0]])
})

test('a failed continuation preserves the first page and retries the same offset', async ({ page }) => {
  await page.locator('#search').fill('rifter')
  await expect(page.locator('#tree .item')).toHaveText('rifter item 0')
  await page.evaluate(() => { window.catalogTest.failNextPage = true })
  await page.locator('.load-more').click()
  await expect(page.locator('#tree [role="status"]')).toContainText('ENGINE_TIMEOUT')
  await expect(page.locator('#tree .item')).toHaveText('rifter item 0')
  await page.locator('.load-more').click()
  await expect(page.locator('#tree .item')).toHaveCount(2)
  await expect(page.locator('#tree [role="status"]')).toHaveCount(0)
  expect((await calls(page)).map(request => request.offset)).toEqual([0, 1, 1])
})

test('Host total above the page limit remains the count while only requested pages are loaded', async ({ page }) => {
  await page.evaluate(() => { window.catalogTest.total = 1000 })
  await page.locator('#search').fill('large')
  await expect(page.locator('#tree .item')).toHaveCount(1)
  await expect(page.locator('#count')).toHaveText('1,000 件')
  await page.locator('.load-more').click()
  await expect(page.locator('#tree .item')).toHaveCount(2)
  await expect(page.locator('#count')).toHaveText('1,000 件')
  expect((await calls(page)).map(request => request.offset)).toEqual([0, 1])
})

test('locally filtered charges label partial counts and allow loading beyond an empty matching page', async ({ page }) => {
  await page.locator('#search').fill('Hail')
  await expect(page.locator('#tree .item')).toHaveText('Hail item 0')
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    workbench.catalogFilter = { moduleTypeId: 2889 }
  })
  await expect(page.locator('#count')).toHaveText('已加载 0 件')
  await expect(page.locator('#tree [role="status"]')).toContainText('加载更多以继续搜索')
  await page.locator('.load-more').click()
  await expect(page.locator('#tree .item')).toHaveText('Hail S')
  await expect(page.locator('#count')).toHaveText('已加载 1 件')
  await page.locator('.load-more').click()
  await expect(page.locator('.load-more')).toHaveCount(0)
  await expect(page.locator('#tree .item')).toHaveText('Hail S')
  await expect(page.locator('#count')).toHaveText('1 件')
})

test('inconsistent Host totals reject a continuation without replacing the known count or items', async ({ page }) => {
  await page.locator('#search').fill('rifter')
  await expect(page.locator('#count')).toHaveText('3 件')
  await page.evaluate(() => { window.catalogTest.inconsistentNextPage = true })
  await page.locator('.load-more').click()
  await expect(page.locator('#tree [role="status"]')).toContainText('ENGINE_SCHEMA')
  await expect(page.locator('#count')).toHaveText('3 件')
  await expect(page.locator('#tree .item')).toHaveText('rifter item 0')
  await expect(page.locator('.load-more')).toBeEnabled()
})
