import { expect, test } from '@playwright/test'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import groupNames from '../../src/lib/characters/skill-group-names.dev.json' with { type: 'json' }

test('packaged character page excludes mock catalogs and does not contact SSO or legacy services', async ({ page },testInfo) => {
  test.skip(testInfo.project.name !== 'new','Production boundary only')
  const root = resolve('dist')
  for (const file of readdirSync(resolve(root,'assets')).filter(f => f.endsWith('.js'))) {
    // Translated diagnostic copy is now shared catalog data, not a fixture leak.
    // Keep the public skill-data sentinel; assert runtime fixture isolation below.
    expect(readFileSync(resolve(root,'assets',file),'utf8')).not.toMatch(/Advanced Planetology/)
  }
  for (const file of readdirSync(root, { recursive: true }).map(String)) {
    expect(file).not.toMatch(/skill-(?:group-)?names|metadata-snapshot/)
    // Check every emitted file, not just JS chunks or a particular asset extension.
    const full = resolve(root, file)
    if (!statSync(full).isFile()) continue
    const content = readFileSync(full, 'utf8')
    const decoded = content.replace(/\\u([\da-f]{4})/gi, (_match, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    expect(content).not.toContain(groupNames.sourceContentSha256)
    expect(content).not.toContain(groupNames.canonicalSkillsSha256)
    expect(content).not.toContain(JSON.stringify(groupNames.namesByBucket))
    expect(content).not.toContain('newfitlabgui-110-localization-metadata/v1')
    // These source labels are unique to the new group companion in renderer inputs,
    // unlike many official labels that legitimately remain in legacy dictionaries.
    for (const sentinel of [groupNames.namesByBucket['飞船操控学'].de, groupNames.namesByBucket['工程学'].ru,
      groupNames.namesByBucket['建筑管理'].ja, groupNames.namesByBucket['护盾'].ru]) {
      expect(decoded).not.toContain(sentinel)
    }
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
