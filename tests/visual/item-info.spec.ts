import { expect, test, type Page } from '@playwright/test'

async function shipInfo(page: Page) {
  await page.locator('#ship').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '查看信息', exact: true }).click()
  await expect(page.locator('#info-content')).not.toContainText('正在读取物品属性')
}

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'new', 'New item information interactions')
  await page.goto('/#library')
  await page.locator('.library-row').first().click()
})

for (const theme of ['dark', 'light'] as const) {
  test(`${theme} item-info identity/tabs remain explicitly unavailable`, async ({ page }) => {
    if (theme === 'light') await page.getByRole('button', { name: '☼ 日间', exact: true }).click()
    await shipInfo(page)
    const window = page.locator('#info-window')
    await expect(window).toHaveAttribute('data-source', 'display-fixture')
    await expect(window).toContainText('裂谷级')
    await expect(window).toContainText('Rifter')
    await expect(window).toContainText('参考估价 · 暂不可用')
    await expect(page.locator('#info-source')).toContainText('非实时引擎')
    await expect(window).not.toContainText(/SDE|ISK|NaN|undefined|读取中|\b0\b/)
    for (const name of ['所需技能', '基础属性', '效果定义']) {
      await window.getByRole('button', { name, exact: true }).click()
      await expect(window.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true')
      await expect(window.locator('[data-info-pane]')).toContainText('不可用')
    }
    await window.getByRole('button', { name: '特性加成', exact: true }).click()
    await expect(window.locator('[data-info-pane]')).toContainText('当前来源未提供特性说明')
    await window.getByRole('button', { name: '关闭物品信息' }).click()
    await expect(window).toHaveCount(0)
    await expect(page.locator('#ship')).toBeFocused()
    await page.keyboard.press('Shift+F10')
    await page.keyboard.press('Enter')
    await expect(page.locator('#info-close')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(window).toHaveCount(0)
    await expect(page.locator('#ship')).toBeFocused()
  })
}

test('ship menu dismisses with focus return or outside click without losing the fit', async ({ page }) => {
  await page.locator('#ship').focus()
  await page.keyboard.press('Shift+F10')
  const menu = page.getByRole('menu', { name: '舰船操作' })
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: '查看信息' })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(page.locator('#ship')).toBeFocused()
  await page.locator('#ship').click({ button: 'right' })
  await page.locator('#search').click()
  await expect(menu).toHaveCount(0)
  await expect(page.locator('#search')).toBeFocused()
  await expect(page.locator('#info-window')).toHaveCount(0)
})

test('non-modal window leaves the workbench usable; Escape does not also clear browser search', async ({ page }) => {
  await shipInfo(page)
  await page.locator('#search').fill('200mm')
  await page.keyboard.press('Escape')
  await expect(page.locator('#info-window')).toHaveCount(0)
  await expect(page.locator('#search')).toHaveValue('200mm')
  await expect(page.locator('#ship')).toBeFocused()
  // A foreground menu takes precedence over the window's Escape handler.
  await shipInfo(page)
  await page.locator('#ship').click({ button: 'right' })
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu', { name: '舰船操作' })).toHaveCount(0)
  await expect(page.locator('#info-window')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('#info-window')).toHaveCount(0)
})

test('titlebar drags, retains its position, clamps to the viewport and survives image failure', async ({ page }) => {
  await page.route('**/rifter.png', route => route.abort())
  await shipInfo(page)
  const window = page.locator('#info-window')
  await expect(window.getByLabel('物品图像不可用')).toBeVisible()
  const before = (await window.boundingBox())!
  await page.mouse.move(before.x + 15, before.y + 15)
  await page.mouse.down()
  await page.mouse.move(before.x + 75, before.y + 65)
  await page.mouse.up()
  const after = (await window.boundingBox())!
  expect(after.x).toBe(before.x + 60)
  expect(after.y).toBe(before.y + 50)
  await page.keyboard.press('Escape')
  await shipInfo(page)
  expect((await window.boundingBox())!.x).toBe(after.x)
  await page.mouse.move(after.x + 15, after.y + 15)
  await page.mouse.down()
  await page.mouse.move(-100, -100)
  await page.mouse.up()
  expect((await window.boundingBox())!.x).toBe(8)
  expect((await window.boundingBox())!.y).toBe(8)
  await page.setViewportSize({ width: 400, height: 350 })
  const narrow = (await window.boundingBox())!
  expect(narrow.width).toBeLessThanOrEqual(384)
  expect(narrow.height).toBeLessThanOrEqual(334)
  expect(narrow.x + narrow.width).toBeLessThanOrEqual(392)
  expect(narrow.y + narrow.height).toBeLessThanOrEqual(342)
  await window.getByRole('button', { name: '关闭物品信息' }).click()
  await expect(page.locator('#ship')).toBeFocused()
})

test('equipment menu and fitted-module/ammo menu request the exact type and return focus', async ({ page }) => {
  await page.locator('#search').fill('200mm AutoCannon II')
  const item = page.locator('#tree .item').first()
  await item.focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: '查看信息', exact: true }).click()
  await expect(page.locator('#info-window h2')).toContainText('200mm')
  await expect(page.locator('#info-source')).toContainText('非实时引擎')
  await expect(page.locator('#info-window').getByRole('button', { name: '特性加成' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(item).toBeFocused()
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    // Synthetic edit state exercises menu identity, not installation/engine acceptance.
    workbench.fitting.input.modules = [{ rack: 'high', index: 0, typeId: 2889, chargeTypeId: 178, state: 'online' }]
  })
  const module = page.locator('.slot[data-rack="high"][data-index="0"] .module')
  await module.focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: '查看信息', exact: true }).click()
  await expect(page.locator('#info-window h2')).toContainText('200mm')
  await page.keyboard.press('Escape')
  await expect(module).toBeFocused()
  const ammo = page.locator('.slot[data-rack="high"][data-index="0"] .ammo')
  await ammo.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '查看信息', exact: true }).click()
  await expect(page.locator('#info-window h2')).toHaveText('碳铅弹 S')
  await page.keyboard.press('Escape')
  await expect(ammo).toBeFocused()
})

test('catalog Host failure is safe; stale responses cannot overwrite a reopened window or navigation', async ({ page }) => {
  await page.evaluate(async () => {
    const storePath = '/src/lib/workbench/store.svelte.ts', contractPath = '/src/lib/engine/host-contract.ts'
    const { workbench } = await import(/* @vite-ignore */ storePath)
    const { HostClientError } = await import(/* @vite-ignore */ contractPath)
    const previous = workbench.catalogClient
    const state = window as unknown as { releaseInfo: () => void }
    let calls = 0
    previous.type = async (typeId: number) => {
      if (++calls === 1) return new Promise(resolve => { state.releaseInfo = () => resolve({ status: 'available',
        value: { typeId, name: 'Stale item', englishName: 'Stale', groupId: 25, path: [] } }) })
      throw new HostClientError('ENGINE_EXIT', 'private path token stderr')
    }
  })
  await page.locator('#ship').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '查看信息', exact: true }).click()
  await expect(page.locator('#info-content')).toContainText('正在读取')
  await page.keyboard.press('Escape')
  await shipInfo(page)
  await expect(page.locator('#info-content')).toContainText('ENGINE_EXIT')
  await page.evaluate(() => (window as unknown as { releaseInfo: () => void }).releaseInfo())
  await expect(page.locator('#info-content')).not.toContainText(/Stale|private path|token|stderr/)
  await page.goto('/#library')
  await expect(page.locator('#info-window')).toHaveCount(0)
  await expect(page.locator('#library-page')).toBeVisible()
})
