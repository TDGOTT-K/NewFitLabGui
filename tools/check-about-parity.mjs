// Supplemental complete about-dialog comparisons. Images stay in memory; no baselines change.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { chromium, expect } from '@playwright/test'

assert.equal(process.platform, 'win32', 'Parity must be checked on Windows Chromium')
const require = createRequire(import.meta.url)
const { getComparator } = require(join(dirname(require.resolve('playwright-core/package.json')),
  'lib/server/utils/comparators.js'))
const compare = getComparator('image/png')
const fixture = JSON.parse(readFileSync(new URL('../reference/fixture.json', import.meta.url), 'utf8'))
const browser = await chromium.launch()

try {
  for (const theme of ['dark', 'light']) {
    const screenshots = []
    for (const origin of ['http://127.0.0.1:5327', 'http://127.0.0.1:5310']) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 },
        deviceScaleFactor: 1, colorScheme: 'dark', locale: 'zh-CN', serviceWorkers: 'block' })
      try {
        await context.route('**/api/**', route => {
          const request = route.request(), path = new URL(request.url()).pathname
          if (request.method() === 'GET') {
            if (path === '/api/library') return route.fulfill({ json: fixture.fits })
            if (path === '/api/characters') return route.fulfill({ json: fixture.characters })
            // Frozen public metadata only; never read storage, tokens, saves or accounts.
            if (['/api/version', '/api/catalog', '/api/loadout-catalog'].includes(path)) return route.continue()
          }
          return route.fulfill({ status: 503, json: { error: '参考环境不连接后端，也不修改存档' } })
        })
        await context.route('https://imfishman.com/announcements/feed.json', route =>
          route.fulfill({ json: { schemaVersion: 1, announcements: [] } }))
        const page = await context.newPage()
        await page.addInitScript(() => localStorage.setItem('fitlab-language', 'zh-CN'))
        await page.goto(origin + '/#library')
        await expect(page.locator('.library-row')).toHaveCount(fixture.fits.length)
        if (theme === 'light') await page.getByRole('button', { name: '☼ 日间', exact: true }).click()
        await page.getByRole('link', { name: '开发者介绍', exact: true }).click()
        await expect(page.locator('#developer-version')).toContainText(' · v')
        await page.evaluate(() => document.fonts.ready)
        await page.locator('.developer-support img').evaluate(image => image.decode())
        const images = []
        for (const scrolled of [false, true]) {
          await page.locator('#flow-dialog .flow-body').evaluate((body, bottom) => { body.scrollTop = bottom ? body.scrollHeight : 0 }, scrolled)
          images.push(await page.locator('#flow-dialog').screenshot({ animations: 'disabled' }))
        }
        screenshots.push(images)
      } finally { await context.close() }
    }
    for (const [index, state] of ['initial', 'scrolled-support'].entries()) {
      const expected = screenshots[0][index], actual = screenshots[1][index]
      const difference = compare(actual, expected, { maxDiffPixelRatio: 0.02 })
      assert.equal(difference, null, `Complete ${theme} about (${state}): ${difference?.errorMessage}`)
      const exact = compare(actual, expected, { maxDiffPixels: 0 })
      const pixels = Number(exact?.errorMessage.match(/(\d+) pixels/)?.[1] ?? 0)
      const total = expected.readUInt32BE(16) * expected.readUInt32BE(20)
      console.log(`PASS complete ${theme} about (${state}): ${pixels}/${total} differing pixels (${(pixels / total * 100).toFixed(3)}%), limit 2%`)
    }
  }
} finally { await browser.close() }
