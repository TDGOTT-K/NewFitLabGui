import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'new', 'GUI catalog interactions only')
  await page.goto('/#library')
  await page.locator('.library-row').click()
  await expect(page.locator('#count')).toHaveText('5,085 件')
})

test('collapsed categories and search by Chinese/English name, category and ID', async ({ page }) => {
  const search = page.locator('#search')
  await expect(page.locator('#tree > details')).toHaveCount(6)
  await expect(page.locator('#tree .item')).toHaveCount(0)
  for (const query of ['碳铅弹 S', 'CARBONIZED LEAD S', '178']) {
    await search.fill(query)
    await expect(page.locator('#tree [data-id="178"]')).toBeVisible()
  }
  await search.fill('射弹弹药')
  await expect(page.locator('#tree [data-id="178"]')).toBeVisible()
  await search.fill('no-matching-type-name')
  await expect(page.locator('#count')).toHaveText('0 件')
  await expect(page.locator('#tree')).toContainText('没有匹配物品')
  await search.press('Escape')
  await expect(page.locator('#count')).toHaveText('5,085 件')
  await expect(page.locator('#tree .item')).toHaveCount(0)
})

test('keyboard navigation, independent search expansion and category filtering', async ({ page }) => {
  const search = page.locator('#search')
  const root = page.locator('#tree > details').first()
  const summary = root.locator(':scope > summary')
  await search.press('ArrowDown')
  await expect(summary).toBeFocused()
  await summary.press('ArrowRight')
  await expect(root).toHaveAttribute('open', '')
  await summary.press('ArrowRight')
  await expect(root.locator('details summary').first()).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(summary).toBeFocused()
  await summary.press('ArrowLeft')
  await expect(root).not.toHaveAttribute('open')
  await summary.press('Enter')
  await expect(root).toHaveAttribute('open', '')
  await search.fill('碳铅弹 S')
  await page.locator('#tree > details > summary').click()
  await expect(page.locator('#tree .item')).toHaveCount(0)
  await search.fill('Carbonized Lead S')
  await expect(page.locator('#tree [data-id="178"]')).toBeVisible()
  await search.press('Escape')
  await expect(root).toHaveAttribute('open', '')
  await summary.press('Shift+F10')
  await expect(page.getByRole('menuitem', { name: '筛选此分类' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('#filter')).toContainText('舰船装备')
  await search.fill('碳铅弹 S')
  await expect(page.locator('#count')).toHaveText('0 件')
  await page.getByRole('button', { name: '清除装备筛选' }).click()
  await expect(search).toBeFocused()
  await expect(page.locator('#tree [data-id="178"]')).toBeVisible()
})

test('selection, Enter/double-click and drag/drop submit intent only; external drops ignored', async ({ page }) => {
  await page.locator('#search').fill('碳铅弹 S')
  const item = page.locator('#tree [data-id="178"]')
  await item.click()
  await expect(item).toHaveAttribute('aria-pressed', 'true')
  await item.press('Enter')
  await expect(page.locator('#message')).toContainText('装备编辑请求 · 178')
  await expect(page.locator('#message')).toContainText('装配未修改')
  const readState = async () => page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    return { request: JSON.parse(JSON.stringify(workbench.equipmentRequest)), drag: workbench.equipmentDrag, slots: workbench.fitting.input.modules }
  })
  expect((await readState()).request).toEqual({ typeId: 178, gesture: 'keyboard', target: null })
  await item.dblclick()
  expect((await readState()).request.gesture).toBe('double-click')
  await item.dragTo(page.locator('.fitting'))
  expect((await readState()).request.gesture).toBe('drag')
  expect((await readState()).drag).toBeNull()
  expect((await readState()).slots).toEqual([])
  await expect(page.locator('#undo')).toBeDisabled()
  await expect(page.locator('#redo')).toBeDisabled()
  const before = (await readState()).request
  await page.locator('.fitting').dispatchEvent('drop', { dataTransfer: await page.evaluateHandle(() => {
    const data = new DataTransfer(); data.setData('text/plain', '999'); return data
  }) })
  expect((await readState()).request).toEqual(before)
  const draft = await page.evaluate(() => JSON.parse(localStorage.getItem('newfitlab.gui.fixture-drafts.v1')!))
  expect(Object.keys(draft).sort()).toEqual(['fitId', 'name', 'notes', 'tags'])
})

test('context menus, unavailable capabilities, Escape/outside close and focus restoration', async ({ page }) => {
  await page.locator('#search').fill('碳铅弹 S')
  const item = page.locator('#tree [data-id="178"]')
  await item.focus(); await item.press('Shift+F10')
  await expect(page.getByRole('menuitem', { name: '安装装备' })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menuitem', { name: '筛选兼容弹药' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).not.toBeVisible()
  await expect(item).toBeFocused()
  for (const name of ['筛选兼容弹药', '安装槽位', '技能需求']) {
    await item.click({ button: 'right' })
    await page.getByRole('menuitem', { name, exact: true }).click()
    await expect(page.getByRole('dialog', { name: '目录能力' })).toContainText('暂不可用')
    await page.keyboard.press('Escape')
    await expect(item).toBeFocused()
  }
  await item.click({ button: 'right' })
  await page.locator('#search').click()
  await expect(page.getByRole('menu')).not.toBeVisible()
  await page.getByRole('button', { name: '进入深渊' }).click()
  await expect(page.getByRole('dialog')).toContainText('深渊目录暂不可用')
  await page.keyboard.press('Escape')
})

test('rack/charge filters cannot invent compatibility; clearing restores the tree', async ({ page }) => {
  for (const filter of [{ rack: 'high', index: 0 }, { moduleTypeId: 123 }]) {
    await page.evaluate(async filter => {
      const path = '/src/lib/workbench/store.svelte.ts'
      const { workbench } = await import(/* @vite-ignore */ path)
      workbench.catalogFilter = filter
    }, filter)
    await expect(page.locator('#count')).toHaveText('不可用')
    await expect(page.locator('#tree')).toContainText('兼容弹药和技能需求暂不可用')
    await expect(page.locator('#tree .item')).toHaveCount(0)
    await page.getByRole('button', { name: '清除装备筛选' }).click()
    await expect(page.locator('#count')).toHaveText('5,085 件')
  }
})

// Supplemental computed-style/interaction check, not complete light pixel parity.
test('light theme computed styles and working search (supplemental)', async ({ page }) => {
  await page.getByRole('button', { name: '☼ 日间', exact: true }).click()
  const styles = await page.locator('.browser').evaluate(element => {
    const panel = getComputedStyle(element)
    const summary = getComputedStyle(element.querySelector('summary')!)
    const input = getComputedStyle(element.querySelector('input')!)
    return { width: element.getBoundingClientRect().width, color: panel.color, summaryColor: summary.color,
      summaryPadding: summary.padding, font: summary.fontSize, inputColor: input.color, inputPadding: input.padding }
  })
  expect(styles).toEqual({ width: 300, color: 'rgb(32, 53, 64)', summaryColor: 'rgb(86, 110, 123)',
    summaryPadding: '7px 6px', font: '12px', inputColor: 'rgb(32, 53, 64)', inputPadding: '9px 10px' })
  await page.locator('#search').fill('碳铅弹 S')
  await expect(page.locator('#tree [data-id="178"]')).toBeVisible()
})

test('slow/stale or failed catalog queries do not replace newer results', async ({ page }) => {
  await page.evaluate(async () => {
    const path = '/src/lib/catalog/adapter.ts'
    const { defaultCatalogClient } = await import(/* @vite-ignore */ path)
    const search = defaultCatalogClient.search.bind(defaultCatalogClient)
    const controls = window as unknown as { releaseCatalogQuery?: () => void }
    defaultCatalogClient.search = async (request: { query: string }) => {
      if (request.query === 'slow-empty') {
        await new Promise<void>(resolve => { controls.releaseCatalogQuery = resolve })
        return { items: [], source: 'display-fixture' }
      }
      if (request.query === 'failed-query') throw new Error('unavailable')
      return search(request)
    }
  })
  const search = page.locator('#search')
  await search.fill('slow-empty')
  await expect(page.locator('#tree')).toHaveAttribute('aria-busy', 'true')
  await expect.poll(() => page.evaluate(() => typeof (window as unknown as { releaseCatalogQuery?: () => void }).releaseCatalogQuery)).toBe('function')
  await search.fill('碳铅弹 S')
  await expect(page.locator('#tree [data-id="178"]')).toBeVisible()
  await page.evaluate(async () => {
    (window as unknown as { releaseCatalogQuery: () => void }).releaseCatalogQuery()
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  await expect(page.locator('#tree [data-id="178"]')).toBeVisible()
  await search.fill('failed-query')
  await expect(page.locator('#count')).toHaveText('不可用')
  await expect(page.locator('#tree')).toContainText('目录查询失败')
  await expect(page.locator('#tree .item')).toHaveCount(0)
  await search.fill('碳铅弹 S')
  await expect(page.locator('#tree [data-id="178"]')).toBeVisible()
})
