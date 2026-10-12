// Visual parity with the frozen EVE-FitLab UI. Both Playwright projects run this spec:
//   old  -> captures reference/old-ui/*.png from the old app (npm run capture-reference)
//   new  -> compares this app against those images (npm run test:visual)
// A region is added to regions.ts when the new view reaches parity; the list only grows.
import { expect, test } from '@playwright/test'
import { REGIONS } from './regions'

for (const region of REGIONS) {
  test(region.name, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === 'new' && !region.implemented, 'Region awaits its implementation issue')
    // Defer before any page setup/navigation: this metadata does not authorize loading
    // the old standalone sandbox, whose entry bundle starts live simulation.
    if (testInfo.project.name === 'old' && region.oldCapture) test.skip(true, region.oldCapture.deferredReason)
    await page.route('https://imfishman.com/announcements/feed.json', route =>
      route.fulfill({ json: { schemaVersion: 1, announcements: [] } }))
    await page.addInitScript(() => localStorage.setItem('fitlab-language', 'zh-CN'))
    await page.goto('/' + region.hash)
    if (testInfo.project.name === 'old') {
      await expect(page.getByRole('button', { name: '下载中心', exact: true })).toBeVisible()
      if (region.hash === '#library') await expect(page.locator('#library-count')).not.toHaveText('')
    }
    if (region.action === 'fitting' || region.action === 'info') {
      await page.locator('.library-row').first().click()
    }
    if (region.action === 'settings') await page.getByRole('link', { name: '设置', exact: true }).click()
    if (region.action === 'about') await page.getByRole('link', { name: '开发者介绍', exact: true }).click()
    if (region.action === 'info') {
      await page.locator('#ship').click({ button: 'right' })
      await page.getByRole('menuitem', { name: '查看信息', exact: true }).click()
      await expect(page.locator('#info-content')).not.toContainText('正在读取物品属性')
    }
    if (region.theme === 'light') await page.getByRole('button', { name: '☼ 日间', exact: true }).click()
    await page.evaluate(() => document.fonts.ready)
    const target = page.locator(region.selector).first()
    await expect(target).toBeVisible()
    await target.evaluate(async element => {
      const visibleImages = [...element.querySelectorAll('img')].filter(image => {
        const bounds = image.getBoundingClientRect()
        return image.checkVisibility() && bounds.width > 0 && bounds.bottom > 0 && bounds.top < innerHeight
      })
      await Promise.all(visibleImages.map(image => image.decode().catch(() => {})))
    })
    await expect(target).toHaveScreenshot(`${region.name}.png`, {
      animations: 'disabled',
      maxDiffPixelRatio: region.tolerance ?? 0.02,
    })
  })
}
