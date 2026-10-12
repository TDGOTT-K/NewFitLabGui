import { expect, test } from '@playwright/test'

test('fixture safety labels remain explicit in English and ship identity stays opaque', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'new', 'GUI localization only')
  await page.addInitScript(() => localStorage.setItem('fitlab-language', 'en'))
  await page.goto('/#sandbox')
  await expect(page.locator('#session-status')).toContainText('Combat engine disconnected')
  await expect(page.locator('#ship-hud b')).toHaveText('裂谷级 · 蓝方样例')
  await page.locator('#script').click()
  await expect(page.locator('.editor-status')).toContainText('Never executed')
  await page.locator('#expand-code').click()
  await expect(page.locator('#sandbox-api')).toContainText('Drafts are never executed or automatically saved')
})
