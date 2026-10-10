// Supplemental live-fixture check, not frozen-reference CI coverage. No images are written.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { chromium, expect } from '@playwright/test'

assert.equal(process.platform, 'win32', 'Parity must be checked on Windows Chromium')
const require = createRequire(import.meta.url)
const playwrightRoot = dirname(require.resolve('playwright-core/package.json'))
// Reuse the exact screenshot comparator from the repository's pinned Playwright version.
const { getComparator } = require(join(playwrightRoot, 'lib/server/utils/comparators.js'))
const compare = getComparator('image/png')
const fixture = JSON.parse(readFileSync(new URL('../reference/fixture.json', import.meta.url), 'utf8'))
const origins = ['http://127.0.0.1:5327', 'http://127.0.0.1:5310']
const browser = await chromium.launch()

try {
  const pages = []
  for (const origin of origins) {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1,
      colorScheme: 'dark', locale: 'zh-CN', serviceWorkers: 'block',
    })
    // Even on the isolated reference server, never read state or call an engine.
    await context.route('**/api/**', async route => {
      const request = route.request()
      const path = new URL(request.url()).pathname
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
    page.on('pageerror', error => console.error(`${origin}: ${error.message}`))
    await page.addInitScript(() => localStorage.setItem('fitlab-language', 'zh-CN'))
    await page.goto(origin + '/#library')
    await expect(page.locator('.library-row')).toHaveCount(fixture.fits.length)
    await page.locator('.library-row').first().click()
    await expect(page.locator('#count')).toHaveText('5,085 件')
    await page.getByRole('button', { name: '☼ 日间', exact: true }).click()
    await page.evaluate(() => document.fonts.ready)
    pages.push(page)
  }

  async function capture(page) {
    const panel = page.locator('.browser')
    await expect(panel).toBeVisible()
    await panel.evaluate(async element => {
      const images = [...element.querySelectorAll('img')].filter(image => image.checkVisibility())
      await Promise.all(images.map(image => image.decode()))
    })
    return panel.screenshot({ animations: 'disabled' })
  }

  const states = [
    { name: 'collapsed', prepare: async () => {} },
    { name: 'header-button-hover', prepare: async page => {
      await page.getByRole('button', { name: '进入深渊', exact: true }).hover()
    } },
    { name: 'category-hover', prepare: async page => {
      await page.locator('#tree > details > summary').first().hover()
    } },
    { name: 'expanded-category', prepare: async page => {
      await page.locator('#tree > details > summary').first().click()
      await expect(page.locator('#tree > details').first()).toHaveAttribute('open', '')
      await page.mouse.move(1400, 880)
    } },
    { name: 'search', prepare: async page => {
      await page.locator('#search').fill('碳铅弹 S')
      await expect(page.locator('#count')).toHaveText('4 件')
      await expect(page.locator('#tree [data-id="178"]')).toBeVisible()
      await page.locator('#search').blur()
    } },
  ]
  for (const state of states) {
    for (const page of pages) {
      await page.mouse.move(1400, 880)
      await state.prepare(page)
    }
    const [expected, actual] = await Promise.all(pages.map(capture))
    const difference = compare(actual, expected, { maxDiffPixelRatio: 0.02 })
    assert.equal(difference, null, `Complete light browser (${state.name}): ${difference?.errorMessage}`)
    const exact = compare(actual, expected, { maxDiffPixels: 0 })
    const pixels = Number(exact?.errorMessage.match(/(\d+) pixels/)?.[1] ?? 0)
    const total = expected.readUInt32BE(16) * expected.readUInt32BE(20)
    console.log(`PASS complete light browser (${state.name}): ${pixels}/${total} differing pixels (${(pixels / total * 100).toFixed(3)}%), limit 2%`)
  }
} finally {
  await browser.close()
}
