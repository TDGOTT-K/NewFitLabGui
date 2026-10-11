// Supplemental Windows dark/light live-fixture check. Never writes reference images or reads saves.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { chromium, expect } from '@playwright/test'

assert.equal(process.platform,'win32','Parity requires Windows Chromium')
const require = createRequire(import.meta.url)
const root = dirname(require.resolve('playwright-core/package.json'))
const compare = require(join(root,'lib/server/utils/comparators.js')).getComparator('image/png')
const fixture = JSON.parse(readFileSync(new URL('../reference/fixture.json',import.meta.url),'utf8'))
const skills = JSON.parse(readFileSync(new URL('../src/lib/characters/display-skills.json',import.meta.url),'utf8'))
const characters = [
  { id:'none',name:'无技能 · 基础对照',source:'内置',skills:[] },
  { id:'all5',name:'全技能 V · 模拟角色',source:'内置',skills:skills.map(s => ({skillTypeId:s.typeId,level:5})) },
]
const browser = await chromium.launch()
try {
  for (const theme of ['dark','light']) {
    const pages = []
    for (const origin of ['http://127.0.0.1:5327','http://127.0.0.1:5310']) {
      const context = await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:1,colorScheme:'dark',locale:'zh-CN',serviceWorkers:'block'})
      await context.route('**/api/**',async route => {
        const r = route.request(), path = new URL(r.url()).pathname
        if (r.method() === 'GET') {
          if (path === '/api/characters') return route.fulfill({json:characters})
          if (path === '/api/library') return route.fulfill({json:fixture.fits})
          if (['/api/catalog','/api/loadout-catalog'].includes(path)) return route.continue()
        }
        return route.fulfill({status:503,json:{error:'只使用固定样例；不读取存档、不连接计算服务、不写入'}})
      })
      await context.route('https://imfishman.com/announcements/feed.json',route => route.fulfill({json:{schemaVersion:1,announcements:[]}}))
      const page = await context.newPage()
      await page.addInitScript(() => localStorage.setItem('fitlab-language','zh-CN'))
      await page.goto(origin+'/#characters')
      await expect(page.locator('#character-skill-count')).toHaveText('0 项已学技能')
      if (theme === 'light') await page.getByRole('button',{name:'☼ 日间',exact:true}).click()
      await page.evaluate(() => document.fonts.ready)
      pages.push(page)
    }
    const states = [
      { name:'no-skills', prepare:async () => {} },
      { name:'all-five', prepare:async page => { await page.locator('.character-person').filter({hasText:'全技能 V'}).click(); await expect(page.locator('#character-skill-count')).toHaveText('505 项已学技能') } },
      { name:'group-expanded', prepare:async page => { await page.locator('.character-skill-group').first().locator('summary').click() } },
      { name:'skill-search', prepare:async page => { await page.locator('#skill-search').fill('射击学'); await page.locator('#skill-search').blur() } },
      { name:'roster-search', prepare:async page => { await page.locator('#character-search').fill('无技能'); await page.locator('#character-search').blur() } },
    ]
    for (const state of states) {
      for (const page of pages) { await state.prepare(page); await page.mouse.move(1400,880) }
      const [expected,actual] = await Promise.all(pages.map(page => page.locator('#characters-page').screenshot({animations:'disabled'})))
      assert.equal(expected.readUInt32BE(16),1440)
      assert.equal(actual.readUInt32BE(16),1440)
      assert.equal(expected.readUInt32BE(20),832)
      assert.equal(actual.readUInt32BE(20),832)
      const difference = compare(actual,expected,{maxDiffPixelRatio:0.02})
      if (difference) throw new Error(`${theme} characters (${state.name}): ${difference.errorMessage}`)
      const exact = compare(actual,expected,{maxDiffPixels:0})
      const pixels = Number(exact?.errorMessage.match(/(\d+) pixels/)?.[1] ?? 0)
      const total = expected.readUInt32BE(16)*expected.readUInt32BE(20)
      console.log(`PASS ${theme} characters (${state.name}): ${pixels}/${total} differing pixels (${(pixels/total*100).toFixed(3)}%), limit 2%`)
    }
    for (const page of pages) await page.context().close()
  }
} finally { await browser.close() }
