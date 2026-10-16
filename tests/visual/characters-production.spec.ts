import { expect, test } from '@playwright/test'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve, sep } from 'node:path'

test('packaged character page excludes mock catalogs and does not contact SSO or legacy services', async ({ page },testInfo) => {
  test.skip(testInfo.project.name !== 'new','Production boundary only')
  const root = resolve('dist')
  for (const file of readdirSync(resolve(root,'assets')).filter(f => f.endsWith('.js'))) {
    // Translated diagnostic copy is now shared catalog data, not a fixture leak.
    // Keep the public skill-data sentinel; assert runtime fixture isolation below.
    expect(readFileSync(resolve(root,'assets',file),'utf8')).not.toMatch(/Advanced Planetology/)
  }
  const requests: string[] = []
  page.on('request',r => { if (new URL(r.url()).origin !== 'http://built-characters.test') requests.push(r.url()) })
  await page.route('http://built-characters.test/**',async route => {
    const path = new URL(route.request().url()).pathname
    const file = resolve(root,'.'+(path === '/' ? '/index.html' : path))
    if (!file.startsWith(root+sep)) return route.abort()
    await route.fulfill({path:file})
  })
  await page.goto('http://built-characters.test/#characters')
  await expect(page.locator('#character-skills')).toContainText('尚未接入 NewFitlab')
  await page.locator('.character-person').filter({hasText:'全技能 V'}).click()
  await expect(page.locator('#character-skill-count')).toHaveText('— 项已学技能')
  await expect(page.locator('#character-skill-points strong')).toHaveText('—')
  await expect(page.locator('.character-skill-group')).toHaveCount(0)
  await expect(page.locator('.character-skill-info')).toHaveCount(0)
  await expect(page.locator('.source-note')).toHaveCount(0)
  await page.getByRole('button',{name:'新增角色或文件夹'}).click()
  await page.getByRole('menuitem',{name:'从 EVE 官网导入',exact:true}).click()
  await expect(page.locator('#character-status')).toContainText('登录和技能导入尚不可用')
  await expect(page.locator('#character-status')).toContainText('Host 认证技能契约（#39）')
  expect(requests).toEqual([])
})
