import { expect, test } from '@playwright/test'
import { resolve, sep } from 'node:path'

test('production keeps the fixture label, unavailable combat and draft non-execution', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'new', 'Production GUI fixture boundary only')
  const root = resolve('dist'), requests: string[] = []
  page.on('request', request => { if (new URL(request.url()).origin !== 'http://built-sandbox.test' || request.method() !== 'GET') requests.push(request.url()) })
  await page.route('http://built-sandbox.test/**', async route => {
    const path = new URL(route.request().url()).pathname
    const file = resolve(root, '.' + (path === '/' ? '/index.html' : path))
    if (!file.startsWith(root + sep)) return route.abort()
    await route.fulfill({ path: file })
  })
  await page.addInitScript(() => localStorage.setItem('fitlab-language', 'zh-CN'))
  await page.goto('http://built-sandbox.test/#sandbox')
  await expect(page.locator('#sandbox-page h1')).toContainText('FIXTURE / DEMO')
  await expect(page.locator('#play')).toBeDisabled()
  await expect(page.locator('#hud-cap-value')).toHaveText('—')
  await page.locator('#script').click()
  await page.locator('#source-code').fill('window.fixtureExecution = true;')
  await page.locator('#source-code').press('Control+Enter')
  await expect(page.locator('#apply-script')).toBeDisabled()
  expect(await page.evaluate(() => 'fixtureExecution' in window)).toBe(false)
  expect(requests).toEqual([])
})
