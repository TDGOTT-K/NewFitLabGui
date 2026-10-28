import { expect, test, type Page } from '@playwright/test'
import type { CatalogQuery } from '../../src/lib/catalog/types'

async function details(page: Page) {
  await page.locator('#search').fill('200mm AutoCannon II')
  await page.locator('#tree [data-id="2889"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '查看信息', exact: true }).click()
  await expect(page.locator('#info-window h2')).toContainText('200mm')
}
async function state(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    return JSON.stringify({ input: workbench.input, revision: workbench.revision, past: workbench.past, future: workbench.future,
      request: workbench.equipmentRequest, storage: { ...localStorage } })
  })
}
test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await page.goto('/#library'); await page.locator('.library-row').first().click()
})
for (const theme of ['dark', 'light']) {
  test(`${theme} equipment details title clears search/filter and locates without editing`, async ({ page }, info) => {
    if (theme === 'light') await page.getByRole('button', { name: '☼ 日间', exact: true }).click()
    await details(page)
    await page.locator('#search').fill('no-matching-location-fixture')
    await expect(page.locator('#count')).toHaveText('0 件')
    await page.getByRole('button', { name: '＋ 拖入物品 · 点击筛选浏览器', exact: true }).click()
    await expect(page.locator('#filter button')).toBeVisible()
    const before = await state(page), title = page.locator('#info-title'), panel = page.locator('#info-window')
    await title.hover()
    expect(await title.evaluate(el => { const s = getComputedStyle(el); return [el.tagName, s.cursor, s.color, s.textDecorationLine, s.fontSize, s.lineHeight] }))
      .toEqual(['A', 'pointer', theme === 'dark' ? 'rgb(211, 224, 233)' : 'rgb(32, 53, 64)', 'none', '11px', '18.7px'])
    // Pointer and native keyboard anchor activation both work repeatedly.
    for (const keyboard of [false, true]) {
      if (keyboard) { await title.focus(); await title.press('Enter') } else await title.click()
      const row = page.locator('#tree [data-id="2889"]')
      await expect(row).toBeFocused(); await expect(row).toHaveClass(/located/)
      await expect(page.locator('#search')).toHaveValue(''); await expect(page.locator('#filter button')).toHaveCount(0)
      await expect(panel).toBeVisible()
      expect(await page.evaluate(async () => {
        const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
        return workbench.selectedTarget
      })).toBeNull()
      expect(await row.evaluate(el => getComputedStyle(el).borderColor))
        .toBe(theme === 'dark' ? 'rgb(134, 203, 208)' : 'rgb(23, 109, 120)')
      expect(await state(page)).toBe(before)
    }
    await page.screenshot({ path: info.outputPath(`item-location-${theme}.png`) })
    await page.keyboard.press('Escape'); await expect(panel).toHaveCount(0)
    // The original search row was removed, so close must not focus a detached node.
    expect(await state(page)).toBe(before)
  })
}

test('locate waits through authoritative paging, but superseding search/close never steals focus', async ({ page }) => {
  await details(page)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    const adapter = workbench.catalogClient, original = adapter.search.bind(adapter)
    const type = await adapter.type(2889)
    if (type.status !== 'available') throw new Error('missing fixture identity')
    const controls = window as unknown as { releaseLocation?: () => void; locationCalls: number[] }
    controls.locationCalls = []
    adapter.search = async (request: CatalogQuery) => {
      if (request.query) return original(request)
      controls.locationCalls.push(request.offset ?? 0)
      if (!request.offset) return { items: [], source: 'display-fixture', total: 1, nextOffset: 1 }
      await new Promise<void>(resolve => { controls.releaseLocation = resolve })
      return { items: [type.value], source: 'display-fixture', total: 1 }
    }
  })
  await page.locator('#info-title').click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { locationCalls: number[] }).locationCalls)).toEqual([0, 1])
  await page.locator('#search').fill('碳铅弹 S')
  await expect(page.locator('#tree [data-id="178"]')).toBeVisible()
  await page.evaluate(() => (window as unknown as { releaseLocation: () => void }).releaseLocation())
  await expect(page.locator('#search')).toBeFocused()
  await expect(page.locator('#tree .located')).toHaveCount(0)
  await page.locator('#info-title').click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { locationCalls: number[] }).locationCalls)).toEqual([0, 1, 0, 1])
  await page.locator('#info-close').click()
  await page.locator('#search').focus()
  await page.evaluate(() => (window as unknown as { releaseLocation: () => void }).releaseLocation())
  await expect(page.locator('#tree')).toHaveAttribute('aria-busy', 'false')
  await expect(page.locator('#search')).toBeFocused(); await expect(page.locator('#tree .located')).toHaveCount(0)
  await expect(page.locator('#info-window')).toHaveCount(0)
})

test('locate clears compatibility filter but retains independent rack selection for the next install', async ({ page }) => {
  await details(page)
  const slot = page.locator('.slot[data-rack="high"][data-index="2"]')
  await slot.locator('.module').click()
  await expect(slot).toHaveClass(/selected/); await expect(page.locator('#filter button')).toBeVisible()
  const before = await state(page)
  await page.locator('#info-title').click()
  await expect(page.locator('#tree [data-id="2889"]')).toBeFocused()
  await expect(slot).toHaveClass(/selected/); await expect(page.locator('#filter button')).toHaveCount(0)
  expect(await state(page)).toBe(before)
  expect(await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    return workbench.selectedTarget
  })).toEqual({ rack: 'high', index: 2 })
})

test('locate owns paged success; missing and failed catalog do not fabricate the item', async ({ page }) => {
  await details(page)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    const adapter = workbench.catalogClient, type = await adapter.type(2889)
    if (type.status !== 'available') throw new Error('missing fixture identity')
    let attempt = 0
    adapter.search = async (request: CatalogQuery) => {
      if (!request.offset) {
        attempt++
        if (attempt === 2) return { items: [], source: 'engine', total: 0 }
        if (attempt === 3) throw new Error('private test failure')
        return { items: [], source: 'engine', total: 1, nextOffset: 1 }
      }
      return { items: [type.value], source: 'engine', total: 1 }
    }
  })
  await page.locator('#info-title').click()
  await expect(page.locator('#tree [data-id="2889"]')).toBeFocused()
  await page.locator('#info-title').click()
  await expect(page.locator('#tree')).toHaveAttribute('aria-busy', 'false')
  await expect(page.locator('#tree [data-id="2889"]')).toHaveCount(0)
  await expect(page.locator('#message')).toContainText('2,889')
  await expect(page.locator('#info-window')).toBeVisible()
  await page.locator('#info-title').click()
  await expect(page.locator('#tree')).toContainText('目录查询失败')
  await expect(page.locator('#tree')).not.toContainText('private test failure')
  await expect(page.locator('#tree [data-id="2889"]')).toHaveCount(0)
  await expect(page.locator('#info-window')).toBeVisible()
})
