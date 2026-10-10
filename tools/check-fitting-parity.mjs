// Supplemental live-fixture parity in both themes, including content below the frozen crop.
// Read-only reference UI; never refreshes baselines or invokes a calculation/save endpoint.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { chromium, expect } from '@playwright/test'

assert.equal(process.platform, 'win32', 'Parity must be checked on Windows Chromium')
const require = createRequire(import.meta.url)
const root = dirname(require.resolve('playwright-core/package.json'))
const compare = require(join(root, 'lib/server/utils/comparators.js')).getComparator('image/png')
const fixture = JSON.parse(readFileSync(new URL('../reference/fixture.json', import.meta.url), 'utf8'))
const browser = await chromium.launch()
try {
  for (const theme of ['dark', 'light']) {
    const contexts = [], pages = []
    for (const origin of ['http://127.0.0.1:5327', 'http://127.0.0.1:5310']) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1,
        colorScheme: 'dark', locale: 'zh-CN', serviceWorkers: 'block' })
      contexts.push(context)
      await context.route('**/api/**', async route => {
        const request = route.request(), path = new URL(request.url()).pathname
        if (request.method() === 'GET') {
          if (path === '/api/library') return route.fulfill({ json: fixture.fits })
          if (path === '/api/characters') return route.fulfill({ json: fixture.characters })
          if (['/api/catalog', '/api/loadout-catalog'].includes(path) || /^\/api\/items\/\d+$/.test(path)) return route.continue()
        }
        return route.fulfill({ status: 503, json: { error: '参考检查不连接计算引擎，也不读取或修改存档' } })
      })
      await context.route('https://imfishman.com/announcements/feed.json', route =>
        route.fulfill({ json: { schemaVersion: 1, announcements: [] } }))
      const page = await context.newPage()
      await page.addInitScript(() => localStorage.setItem('fitlab-language', 'zh-CN'))
      await page.goto(origin + '/#library'); await page.locator('.library-row').first().click()
      await expect(page.locator('#slots .slot')).toHaveCount(13)
      if (theme === 'light') await page.getByRole('button', { name: '☼ 日间', exact: true }).click()
      await page.evaluate(() => document.fonts.ready)
      await page.locator('.fitting').evaluate(async element => {
        await Promise.all([...element.querySelectorAll('img')].map(image => image.decode()))
      })
      pages.push(page)
    }
    for (const state of ['initial', 'selected', 'inventory']) {
      for (const page of pages) {
        if (state === 'selected') await page.locator('#slots .module').first().click()
        if (state === 'inventory') await page.locator('.fitting').evaluate(element => { element.scrollTop = element.scrollHeight })
        await page.mouse.move(1400, 880)
      }
      const [expected, actual] = await Promise.all(pages.map(page => page.locator('.fitting').screenshot({ animations: 'disabled' })))
      const difference = compare(actual, expected, { maxDiffPixelRatio: 0.02 })
      assert.equal(difference, null, `${theme} fitting (${state}): ${difference?.errorMessage}`)
      const exact = compare(actual, expected, { maxDiffPixels: 0 })
      const pixels = Number(exact?.errorMessage.match(/(\d+) pixels/)?.[1] ?? 0)
      const total = expected.readUInt32BE(16) * expected.readUInt32BE(20)
      console.log(`PASS ${theme} fitting (${state}): ${pixels}/${total} differing pixels (${(pixels / total * 100).toFixed(3)}%), limit 2%`)
    }
    for (const context of contexts) await context.close()
  }
} finally { await browser.close() }
