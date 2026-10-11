// Supplemental Windows live-fixture check. Images stay in memory; references are immutable.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { chromium, expect } from '@playwright/test'

assert.equal(process.platform, 'win32', 'Parity must be checked on Windows Chromium')
const require = createRequire(import.meta.url)
const { getComparator } = require(join(dirname(require.resolve('playwright-core/package.json')), 'lib/server/utils/comparators.js'))
const compare = getComparator('image/png')
const fixture = JSON.parse(readFileSync(new URL('../reference/fixture.json', import.meta.url), 'utf8'))
const browser = await chromium.launch()
try {
  for (const theme of ['dark', 'light']) {
    const pages = []
    for (const origin of ['http://127.0.0.1:5327', 'http://127.0.0.1:5310']) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 },
        deviceScaleFactor: 1, colorScheme: 'dark', locale: 'zh-CN', serviceWorkers: 'block' })
      await context.route('**/api/**', route => {
        const request = route.request(), path = new URL(request.url()).pathname
        if (request.method() === 'GET') {
          if (path === '/api/library') return route.fulfill({ json: fixture.fits })
          if (path === '/api/characters') return route.fulfill({ json: fixture.characters })
          if (['/api/catalog', '/api/loadout-catalog', '/api/items/587'].includes(path)) return route.continue()
        }
        return route.fulfill({ status: 503, json: { error: '参考环境不连接计算引擎，也不修改存档' } })
      })
      await context.route('https://imfishman.com/announcements/feed.json', route =>
        route.fulfill({ json: { schemaVersion: 1, announcements: [] } }))
      const page = await context.newPage()
      await page.addInitScript(() => localStorage.setItem('fitlab-language', 'zh-CN'))
      await page.goto(origin + '/#library')
      await expect(page.locator('.library-row')).toHaveCount(fixture.fits.length)
      await page.locator('.library-row').first().click()
      if (theme === 'light') await page.getByRole('button', { name: '☼ 日间', exact: true }).click()
      await page.locator('#ship').click({ button: 'right' })
      await page.getByRole('menuitem', { name: '查看信息', exact: true }).click()
      await expect(page.locator('#info-content')).not.toContainText('正在读取物品属性')
      await expect(page.locator('#info-content')).toContainText('装配参数暂不可用')
      await page.evaluate(() => document.fonts.ready)
      await page.locator('#info-window img').evaluate(image => image.decode())
      pages.push(page)
    }
    for (const state of ['initial', 'close-hover', 'dragged']) {
      for (const page of pages) {
        if (state === 'close-hover') await page.locator('#info-close').hover()
        if (state === 'dragged') {
          const bounds = await page.locator('#info-window').boundingBox()
          await page.mouse.move(bounds.x + 15, bounds.y + 15)
          await page.mouse.down()
          await page.mouse.move(bounds.x + 85, bounds.y + 55)
          await page.mouse.up()
        }
      }
      const [expected, actual] = await Promise.all(pages.map(page => page.locator('#info-window').screenshot({ animations: 'disabled' })))
      const difference = compare(actual, expected, { maxDiffPixelRatio: 0.02 })
      assert.equal(difference, null, `${theme} ${state} complete item-info: ${difference?.errorMessage}`)
      const exact = compare(actual, expected, { maxDiffPixels: 0 })
      const pixels = Number(exact?.errorMessage.match(/(\d+) pixels/)?.[1] ?? 0)
      const total = expected.readUInt32BE(16) * expected.readUInt32BE(20)
      console.log(`PASS ${theme} ${state} item-info: ${pixels}/${total} differing pixels (${(pixels / total * 100).toFixed(3)}%), limit 2%`)
    }
    for (const page of pages) await page.context().close()
  }
} finally { await browser.close() }
