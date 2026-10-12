import { expect, test } from '@playwright/test'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { t } from '../../src/lib/i18n/keyed/messages'

test('production renderer has no display catalog and reports unavailable after search/reload', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'new', 'Production GUI catalog boundary only')
  const buildRoot = resolve('dist')
  const rendererScripts = readdirSync(resolve(buildRoot, 'assets')).filter(name => name.endsWith('.js'))
  expect(rendererScripts.length).toBeGreaterThan(0)
  for (const script of rendererScripts) {
    // This equipment identity occurs in the display fixture, not the public hull library.
    expect(readFileSync(resolve(buildRoot, 'assets', script), 'utf8')).not.toContain('Carbonized Lead S')
  }
  // Exercise the actual npm run build output without a second dev server or fixture injection.
  await page.route('http://built-gui.test/**', async route => {
    const pathname = new URL(route.request().url()).pathname
    const asset = resolve(buildRoot, '.' + (pathname === '/' ? '/index.html' : pathname))
    if (!asset.startsWith(buildRoot + sep)) { await route.abort(); return }
    await route.fulfill({ path: asset })
  })
  await page.goto('http://built-gui.test/#library')
  await page.locator('.library-row').click()
  await expect(page.locator('#count')).toHaveText('不可用')
  await expect(page.locator('#count')).toHaveAttribute('title', '目录服务未连接')
  await expect(page.locator('#tree')).toContainText('尚未接入 NewFitlab 目录服务')
  await expect(page.locator('#tree .item, #tree details')).toHaveCount(0)
  await expect(page.locator('#catalog-source')).not.toContainText('固定演示目录')
  await expect(page.locator('#slots')).toHaveAttribute('data-source', 'unavailable')
  await expect(page.locator('#slots')).toContainText(t('zh-CN', 'slots.layoutUnavailable'))
  await expect(page.locator('#slots .slot')).toHaveCount(0)
  await expect(page.locator('#fitting-source')).not.toContainText('固定视觉样例')
  await page.locator('#search').fill('碳铅弹 S')
  await expect(page.locator('#count')).toHaveText('不可用')
  await expect(page.locator('#tree .item')).toHaveCount(0)
  await page.reload()
  await expect(page.locator('#count')).toHaveText('不可用')
  await expect(page.locator('#tree .item')).toHaveCount(0)
  await expect(page.locator('#undo')).toBeDisabled()
})
