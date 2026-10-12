import { expect, test } from '@playwright/test'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { catalogs } from '../../src/lib/i18n/keyed/messages'

for (const connected of [false, true]) {
  test(`production item-info ${connected ? 'uses Host metadata' : 'stays unavailable without a Host'}`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'new', 'Production item-info boundary only')
    const buildRoot = resolve('dist')
    for (const script of readdirSync(resolve(buildRoot, 'assets')).filter(name => name.endsWith('.js'))) {
      expect(readFileSync(resolve(buildRoot, 'assets', script), 'utf8')).not.toContain('它诞生于米玛塔尔起义期间')
    }
    const remoteRequests: string[] = []
    page.on('request', request => {
      if (new URL(request.url()).origin !== 'http://built-item-info.test') remoteRequests.push(request.url())
    })
    await page.route('http://built-item-info.test/**', async route => {
      const pathname = new URL(route.request().url()).pathname
      const asset = resolve(buildRoot, '.' + (pathname === '/' ? '/index.html' : pathname))
      if (!asset.startsWith(buildRoot + sep)) { await route.abort(); return }
      await route.fulfill({ path: asset })
    })
    if (connected) await page.addInitScript(() => {
      const type = { typeId: 587, name: 'Host catalog identity', groupId: 25, categoryId: 6, published: true }
      const state = window as unknown as { fitlabEngine: unknown; typeRequests: unknown[] }
      state.typeRequests = []
      state.fitlabEngine = {
        evaluateFit: async () => ({ ok: false, error: { code: 'ENGINE_EXIT', message: 'private path stderr' } }),
        searchCatalog: async () => ({ ok: true, result: { total: 0, offset: 0, types: [] } }),
        engineInfo: async () => ({ ok: true, result: { schemaVersion: 'fit-eval-v1', engineVersion: 'test',
          dataBuild: 1, dataSourceSha256: 'test', unsupported: [], categories: [] } }),
        catalogType: async (params: unknown) => {
          state.typeRequests.push(params)
          return { ok: true, result: { type, groupName: 'Host Frigate', rack: null, attributes: { 48: 99 }, requiredSkills: [] } }
        },
        catalogCharges: async () => ({ ok: true, result: { total: 0, offset: 0, types: [] } }),
      }
    })
    await page.goto('http://built-item-info.test/#library')
    await page.locator('.library-row').first().click()
    await page.locator('#ship').click({ button: 'right' })
    await page.getByRole('menuitem', { name: '查看信息', exact: true }).click()
    await expect(page.locator('#info-content')).not.toContainText('正在读取物品属性')
    const window = page.locator('#info-window')
    await expect(window).not.toContainText(/固定演示|米玛塔尔起义|private path|stderr|\b99\b/)
    if (connected) {
      await expect(window).toHaveAttribute('data-source', 'engine')
      await expect(window.locator('h2')).toHaveText('Host catalog identity')
      await expect(window).toContainText('属性、特性与效果显示尚未验收')
      expect(await page.evaluate(() => (window as unknown as { typeRequests: unknown[] }).typeRequests)).toEqual([{ typeId: 587 }])
    } else {
      await expect(window).toHaveAttribute('data-source', 'unavailable')
      await expect(window.locator('h2')).toHaveCount(0)
      await expect(window.locator('[role="status"]')).toHaveText(catalogs['zh-CN']['itemInfo.diagnosticCatalogUnavailable'])
    }
    await page.keyboard.press('Escape')
    await expect(page.locator('#ship')).toBeFocused()
    expect(remoteRequests).toEqual([])
  })
}
