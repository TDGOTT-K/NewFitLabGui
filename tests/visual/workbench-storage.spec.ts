import { expect, test } from '@playwright/test'

test('throwing localStorage getter preserves app load, navigation and in-memory editing', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'new', 'Independent GUI storage failure only')
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() { throw new DOMException('Storage acquisition denied', 'SecurityError') },
    })
  })
  await page.goto('/#library')
  await expect(page.locator('.library-row')).toContainText('裂谷级 · 参考装配')
  await page.locator('.library-row').click()
  await expect(page).toHaveURL(/#fitting$/)
  await expect(page.locator('#editor-page h1')).toHaveText('裂谷级 · 参考装配')
  await expect(page.locator('#save')).toContainText('草稿存储失败')
  await page.getByRole('button', { name: '编辑装配名称' }).click()
  const name = page.getByRole('textbox', { name: '装配名称', exact: true })
  await name.fill('Memory-only draft'); await name.press('Enter')
  await expect(page.locator('#editor-page h1')).toHaveText('Memory-only draft')
  await page.locator('#save-fit').click()
  await expect(page.locator('#save')).toContainText('草稿存储失败')
  await expect(page.locator('#message')).toHaveText('GUI 草稿存储失败，请勿关闭窗口')
  await page.getByRole('link', { name: '← 装配库', exact: true }).click()
  await expect(page.locator('.library-row')).toContainText('裂谷级 · 参考装配')
  await page.locator('.library-row').click()
  await expect(page.locator('#editor-page h1')).toHaveText('Memory-only draft')
  await page.locator('#undo').click()
  await expect(page.locator('#editor-page h1')).toHaveText('裂谷级 · 参考装配')
  await expect(page.locator('#save')).toContainText('草稿存储失败')
  await page.getByRole('button', { name: '☼ 日间', exact: true }).click()
  await expect(page.locator('html')).toHaveClass(/light/)
  expect(errors).toEqual([])
})
