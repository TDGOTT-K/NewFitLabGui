import { expect, test, type Page } from '@playwright/test'

async function resizeViewport(page: Page, size: { width: number; height: number }) {
  // setViewportSize can return before Chromium delivers window.resize. Arm the
  // listener first, then cross that actual event (and its render) before opening
  // another menu: resize intentionally dismisses even a newly opened menu.
  const boundary = await page.evaluateHandle(() => ({
    delivered: new Promise<{ width: number; height: number; trusted: boolean }>(resolve => {
      window.addEventListener('resize', event => {
        requestAnimationFrame(() => resolve({ width: innerWidth, height: innerHeight, trusted: event.isTrusted }))
      }, { once: true })
    }),
  }))
  try {
    await page.setViewportSize(size)
    expect(await boundary.evaluate(async state => state.delivered)).toEqual({ ...size, trusted: true })
  } finally {
    await boundary.dispose()
  }
}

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

// Old app.js:365–383 + style.css #menu: supplemental behavior/style parity,
// not a new frozen screenshot or evidence that unsupported actions now work.
test('equipment menu follows pointer and keyboard origin without editing or scrolling', async ({ page }) => {
  await page.locator('#search').fill('碳铅弹 S')
  const item = page.locator('#tree [data-id="178"]'), menu = page.getByRole('menu')
  const readDraft = () => page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    return JSON.stringify({ input: workbench.input, past: workbench.past, future: workbench.future,
      revision: workbench.revision, request: workbench.equipmentRequest,
      storage: Object.fromEntries(Object.entries(localStorage).filter(([key]) => key !== 'fitlab.theme')) })
  })
  await expect(item).toBeVisible()
  const before = await readDraft(), row = (await item.boundingBox())!
  for (const theme of ['dark', 'light']) {
    if (theme === 'light') await page.getByRole('button', { name: '☼ 日间', exact: true }).click()
    const scroll = await page.locator('#tree').evaluate(el => el.scrollTop)
    for (const gesture of ['pointer', 'keyboard']) {
      if (gesture === 'pointer') {
        await item.evaluate(el => el.addEventListener('contextmenu', event => {
          const pointer = event as MouseEvent
          ;(window as unknown as { menuPointer: number[] }).menuPointer = [pointer.clientX, pointer.clientY]
        }, { once: true }))
        await item.click({ button: 'right', position: { x: 35, y: 22 } })
      }
      else { await item.focus(); await item.press('Shift+F10') }
      await expect(menu.getByRole('menuitem').first()).toBeFocused()
      // Wait for the old menu's 100ms appear treatment to settle, not mask it.
      await expect.poll(() => menu.evaluate(el => getComputedStyle(el).transform)).toBe('none')
      const rect = (await menu.boundingBox())!
      expect(rect.width).toBe(250)
      const pointer = await page.evaluate(() => (window as unknown as { menuPointer: number[] }).menuPointer)
      expect(rect.x).toBe(gesture === 'pointer' ? pointer[0] : row.x)
      expect(rect.y).toBe(gesture === 'pointer' ? pointer[1] : row.y + row.height)
      expect(await menu.evaluate(el => { const s = getComputedStyle(el); return [s.position, s.zIndex, s.borderColor, s.padding] }))
        .toEqual(['fixed', '100', 'rgb(82, 114, 126)', '5px'])
      const first = menu.getByRole('menuitem').first()
      expect(await first.evaluate(el => { const s = getComputedStyle(el); return [s.display, s.gap, s.padding] })).toEqual(['flex', '10px', '9px'])
      await expect(first.locator('svg')).toHaveAttribute('aria-hidden', 'true')
      await page.keyboard.press('End'); await expect(menu.getByRole('menuitem').last()).toBeFocused()
      await page.keyboard.press('Home'); await expect(first).toBeFocused()
      await page.keyboard.press('ArrowUp'); await expect(menu.getByRole('menuitem').last()).toBeFocused()
      await page.keyboard.press('Tab'); await expect(menu).not.toBeVisible()
      await item.press('Shift+F10'); await page.keyboard.press('Escape')
      await expect(menu).not.toBeVisible(); await expect(item).toBeFocused()
      expect(await page.locator('#tree').evaluate(el => el.scrollTop)).toBe(scroll)
    }
  }
  // Theme is the sole intentional preference change; it is not part of the draft.
  await page.getByRole('button', { name: '☾ 夜间', exact: true }).click()
  expect(await readDraft()).toBe(before)
})

test('equipment menu clamps viewport edges and distinguishes internal from outside dismissal', async ({ page }) => {
  await page.locator('#search').fill('碳铅弹 S')
  const item = page.locator('#tree [data-id="178"]'), menu = page.getByRole('menu')
  const openAt = (x: number, y: number) => item.evaluate((el, { x, y }) => {
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y }))
  }, { x, y })
  await openAt(1438, 898)
  await expect(menu).toBeVisible()
  await expect.poll(() => menu.evaluate(el => getComputedStyle(el).transform)).toBe('none')
  let rect = (await menu.boundingBox())!
  // Match old offsetHeight rounding exactly, including a fractional CSS height.
  expect(rect.x + rect.width).toBe(1432)
  expect(rect.y).toBe(900 - await menu.evaluate(el => (el as HTMLElement).offsetHeight) - 8)
  await menu.dispatchEvent('wheel', { deltaY: 10 }); await expect(menu).toBeVisible()
  await menu.getByRole('menuitem').first().dispatchEvent('pointerdown'); await expect(menu).toBeVisible()
  await page.locator('#search').dispatchEvent('wheel', { deltaY: 10 }); await expect(menu).not.toBeVisible()
  await openAt(-10, -10)
  await expect.poll(() => menu.evaluate(el => getComputedStyle(el).transform)).toBe('none')
  rect = (await menu.boundingBox())!
  expect(rect.x).toBe(8); expect(rect.y).toBe(8)
  await resizeViewport(page, { width: 1440, height: 880 }); await expect(menu).not.toBeVisible()
  // A smaller viewport scrolls INSIDE the menu, never beyond its 8px margins.
  await resizeViewport(page, { width: 240, height: 200 })
  await openAt(239, 199)
  await expect.poll(() => menu.evaluate(el => getComputedStyle(el).transform)).toBe('none')
  rect = (await menu.boundingBox())!
  expect(rect.x).toBe(8); expect(rect.y).toBe(8)
  expect(rect.width).toBe(224); expect(rect.height).toBe(184)
  expect(await menu.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true)
  await menu.dispatchEvent('wheel', { deltaY: 50 }); await expect(menu).toBeVisible()
  await page.locator('#search').dispatchEvent('pointerdown'); await expect(menu).not.toBeVisible()
})

test('a late resize dismisses the new equipment menu rather than leaving an unfinished animation', async ({ page }) => {
  await page.locator('#search').fill('碳铅弹 S')
  const item = page.locator('#tree [data-id="178"]'), menu = page.getByRole('menu')
  await item.press('Shift+F10')
  await expect(menu).toBeVisible()
  // Impose the observed open-then-resize ordering without racing the renderer's
  // frame schedule. The clamp test above also verifies real, trusted resizes.
  await page.evaluate(() => window.dispatchEvent(new Event('resize')))
  await expect(menu).toHaveCount(0)
  await item.press('Shift+F10')
  await expect(menu).toBeVisible()
  await expect.poll(() => menu.evaluate(el => getComputedStyle(el).transform)).toBe('none')
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(item).toBeFocused()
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
