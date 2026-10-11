// Supplemental live-fixture parity; never writes or refreshes reference screenshots.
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
      await context.route('**/api/**', route => {
        const request = route.request(), path = new URL(request.url()).pathname
        if (request.method() === 'GET') {
          if (path === '/api/library') return route.fulfill({ json: fixture.fits })
          if (path === '/api/characters') return route.fulfill({ json: fixture.characters })
          // Frozen reference metadata only; never query the user's current directory.
          if (path === '/api/storage') return route.fulfill({ json: { directory: 'D:\\FitLab\\Data' } })
          if (['/api/version', '/api/catalog', '/api/loadout-catalog'].includes(path) || /^\/api\/items\/\d+$/.test(path)) return route.continue()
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
      await page.getByRole('link', { name: '设置', exact: true }).click()
      await expect(page.locator('#settings-theme')).toHaveValue(theme)
      if (origin.endsWith('5327')) await expect(page.locator('[data-update-version]')).not.toContainText('正在读取')
      await page.evaluate(() => document.fonts.ready)
      screenshots.push(await page.locator('#flow-dialog').screenshot({ animations: 'disabled' }))
      await context.close()
    }
    const [expected, actual] = screenshots
    const difference = compare(actual, expected, { maxDiffPixelRatio: 0.02 })
    assert.equal(difference, null, `Complete ${theme} settings: ${difference?.errorMessage}`)
    const exact = compare(actual, expected, { maxDiffPixels: 0 })
    const pixels = Number(exact?.errorMessage.match(/(\d+) pixels/)?.[1] ?? 0)
    const total = expected.readUInt32BE(16) * expected.readUInt32BE(20)
    console.log(`PASS complete ${theme} settings: ${pixels}/${total} differing pixels (${(pixels / total * 100).toFixed(3)}%), limit 2%`)
  }
} finally {
  await browser.close()
}
