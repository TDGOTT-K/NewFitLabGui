import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'new', 'New inspector unavailable-state interactions only')
  await page.goto('/#library')
  await page.locator('.library-row').first().click()
})

for (const theme of ['dark', 'light'] as const) {
  test(`${theme} inspector exposes unavailable values with reference geometry`, async ({ page }) => {
    if (theme === 'light') await page.getByRole('button', { name: '☼ 日间', exact: true }).click()
    await expect(page.locator('#engine-status')).toHaveText('计算不可用 · 当前数据不可用')
    await expect(page.locator('#ship img')).toHaveAttribute('src', './rifter-render.png')
    await page.locator('#ship img').evaluate(async (image: HTMLImageElement) => image.decode())
    await expect(page.locator('.ship-label')).toHaveText('Rifter')
    await expect(page.locator('.ship-caption')).toContainText('裂谷级')
    await expect(page.locator('.ship-caption')).toContainText('暂不可用')
    await expect(page.locator('.inspector .notice')).toContainText('演示模式')
    await expect(page.locator('#ship-stats')).toContainText('资源、属性与估价暂不可用')
    await expect(page.locator('#resources')).toHaveAccessibleName('CPU、能量栅格与其他资源数值不可用')
    await expect(page.locator('.inspector')).not.toContainText(/参考环境|静态估算|\b0\b|NaN|undefined/)
    await expect(page.locator('.inspector progress')).toHaveCount(0)
    await expect(page.locator('#active-scenario option')).toHaveText(['不应用情景'])
    const geometry = await page.locator('.inspector, #ship, #resources, #scenario-controls').evaluateAll(elements =>
      elements.map(element => { const r = element.getBoundingClientRect(); return { width: r.width, height: r.height } }))
    expect(geometry).toEqual([{ width: 260, height: 650 }, { width: 249, height: 250 },
      { width: 249, height: 79 }, { width: 249, height: 145.734375 }])
    const colors = await page.locator('.inspector').evaluate(element => {
      const style = getComputedStyle(element)
      return { color: style.color, token: style.getPropertyValue('--text').trim() }
    })
    expect(colors.color).toBe(theme === 'dark' ? 'rgb(211, 224, 233)' : 'rgb(32, 53, 64)')
  })
}

test('ship keyboard/context actions and scenario settings honestly explain unavailable capabilities', async ({ page }) => {
  const dialog = page.getByRole('dialog', { name: '功能尚未接入' })
  await page.locator('#edit-scenario').click()
  await expect(dialog).toContainText('情景设置尚未接入')
  await expect(dialog).toContainText('不会读取或修改个人存档')
  await page.keyboard.press('Escape')
  await expect(page.locator('#edit-scenario')).toBeFocused()
  await page.locator('#ship').focus()
  await page.keyboard.press('Enter')
  await expect(dialog).toContainText('舰船信息与装备安装尚未接入')
  await dialog.getByRole('button', { name: '关闭' }).click()
  await expect(page.locator('#ship')).toBeFocused()
  await page.keyboard.press('Shift+F10')
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await page.locator('#ship').click({ button: 'right' })
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('#active-scenario')).toHaveValue('')
  await expect(page.locator('#ship-stats')).toContainText('暂不可用')
})

test('ship image failure retains geometry and clear fallback', async ({ page }) => {
  await page.route('**/rifter-render.png', route => route.abort())
  await page.reload()
  await expect(page.locator('#ship .image-unavailable')).toHaveText('舰船图像不可用')
  await expect(page.locator('#ship')).toHaveCSS('height', '250px')
  await expect(page.locator('#engine-status')).toContainText('计算不可用')
})

test('narrow inspector places ship beside resources and stats below both', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 })
  await expect(page.locator('#engine-status')).toHaveText('计算不可用 · 当前数据不可用')
  const geometry = await page.locator('.inspector, #ship, #engine-status, #ship-stats').evaluateAll(elements =>
    elements.map(element => { const r = element.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, bottom: r.bottom } }))
  const [inspector, ship, status, stats] = geometry
  expect(ship!.width).toBe(220)
  expect(ship!.x).toBe(inspector!.x)
  expect(status!.x).toBeGreaterThan(ship!.x + ship!.width)
  expect(stats!.x).toBe(inspector!.x)
  expect(stats!.y).toBeGreaterThanOrEqual(ship!.bottom)
  await expect(page.locator('#ship-stats')).toContainText('资源、属性与估价暂不可用')
})
