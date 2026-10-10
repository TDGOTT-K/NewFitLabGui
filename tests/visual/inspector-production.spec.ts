import { expect, test } from '@playwright/test'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve, sep } from 'node:path'

test('production inspector never constructs a mock or displays invented numerical results', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'new', 'Production inspector boundary only')
  const buildRoot = resolve('dist')
  for (const script of readdirSync(resolve(buildRoot, 'assets')).filter(name => name.endsWith('.js'))) {
    // Match the mock client's issue message, not the existing library's unavailable-price tooltip.
    expect(readFileSync(resolve(buildRoot, 'assets', script), 'utf8')).not.toMatch(/message:\s*["']演示模式：尚未接入计算引擎["']/)
  }
  const remoteRequests: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).origin !== 'http://built-inspector.test') remoteRequests.push(request.url())
  })
  await page.route('http://built-inspector.test/**', async route => {
    const pathname = new URL(route.request().url()).pathname
    const asset = resolve(buildRoot, '.' + (pathname === '/' ? '/index.html' : pathname))
    if (!asset.startsWith(buildRoot + sep)) { await route.abort(); return }
    await route.fulfill({ path: asset })
  })
  await page.goto('http://built-inspector.test/#library')
  await page.locator('.library-row').first().click()
  await expect(page.locator('#engine-status')).toHaveText('计算不可用 · 当前数据不可用')
  await expect(page.locator('.inspector .notice')).toHaveText('尚未接入可用计算结果，不会修改存档')
  await expect(page.locator('.inspector')).not.toContainText(/演示模式|静态估算|参考环境|\b0\b/)
  await expect(page.locator('#ship-stats')).toContainText('资源、属性与估价暂不可用')
  await expect(page.locator('.inspector progress')).toHaveCount(0)
  await page.locator('#ship img').evaluate(async (image: HTMLImageElement) => image.decode())
  await page.reload()
  await expect(page.locator('#engine-status')).toContainText('计算不可用')
  expect(remoteRequests).toEqual([])
})
