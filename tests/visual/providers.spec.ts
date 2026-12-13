import { expect, test, type Page } from '@playwright/test'
import { fixtureElectron as _electron } from '../helpers/fixture-electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unavailableQuote } from '../../src/lib/providers/client'
import type { MarketQuote } from '../../src/lib/providers/types'
import { waitForDesktopApplication } from '../helpers/desktop-startup'

async function openPrice(page: Page) {
  await page.locator('#ship').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '查看信息', exact: true }).click()
  await expect(page.locator('#info-content')).not.toContainText('正在读取物品属性')
  return page.getByLabel('物品参考估价')
}
const quote = (): MarketQuote => ({ ...unavailableQuote(587), status: 'available', value: 1234.5,
  source: { ...unavailableQuote(587).source, fetchedAt: '2026-01-01T00:00:00Z', contentSha256: 'a'.repeat(64), cacheState: 'fresh', reason: null } })

test.beforeEach(async ({}, testInfo) => {
  test.skip(testInfo.project.name !== 'new', 'New provider boundary interactions')
})

test('disconnected browser import does not navigate, migrate accounts, change a draft or make provider requests', async ({ page }) => {
  const requests: string[] = []
  page.on('request', request => {
    if (/login\.eveonline|esi\.evetech|\/api\/eve|\/api\/prices/.test(request.url())) requests.push(request.url())
  })
  await page.goto('/#characters')
  await page.evaluate(() => {
    localStorage.setItem('fitlab-character-draft', 'legacy-sentinel')
    localStorage.setItem('fitlab-account', 'legacy-sentinel')
  })
  await page.getByRole('button', { name: '新增角色或文件夹' }).click()
  await page.getByRole('menuitem', { name: '新建自定义角色', exact: true }).click()
  await page.getByRole('textbox', { name: '角色名称', exact: true }).fill('GUI fixture draft')
  await page.getByRole('button', { name: '创建', exact: true }).click()
  const before = await page.evaluate(() => ({ ...localStorage }))
  await page.getByRole('button', { name: '新增角色或文件夹' }).click()
  await page.getByRole('menuitem', { name: '从 EVE 官网导入', exact: true }).click()
  await expect(page.locator('#character-status')).toContainText('Host 认证技能契约（#39）')
  await expect(page.locator('#character-status')).toContainText('尚未同步技能')
  await expect(page.getByRole('button', { name: '保存修改', exact: true })).toBeVisible()
  expect(await page.evaluate(() => ({ ...localStorage }))).toEqual(before)
  expect(page.url()).toContain('#characters')
  expect(requests).toEqual([])
  await page.getByRole('button', { name: '保存修改', exact: true }).click()
  await expect(page.locator('.character-person').filter({ hasText: 'GUI fixture draft' })).toBeVisible()
})

for (const theme of ['dark', 'light'] as const) {
  test(`${theme} disconnected prices explain consent without a zero or provider request`, async ({ page }) => {
    const requests: string[] = []
    page.on('request', request => { if (/esi\.evetech|\/api\/prices/.test(request.url())) requests.push(request.url()) })
    await page.goto('/#library')
    if (theme === 'light') await page.getByRole('button', { name: '☼ 日间', exact: true }).click()
    await page.locator('.library-row').first().click()
    const price = await openPrice(page)
    await expect(price).toHaveText('参考估价 · 暂不可用')
    await expect(price).toHaveAttribute('data-cache-state', 'disconnected')
    await expect(price).toHaveAttribute('title', /ESI Tranquility.*无可用快照.*需要桌面端价格来源同意/)
    expect(requests).toEqual([])
  })
}

test('main bridge quote states retain source/time/cache and never change fit totals', async ({ page }) => {
  const fresh = quote()
  const quotes: MarketQuote[] = [fresh,
    { ...fresh, source: { ...fresh.source, cacheState: 'cached' } },
    { ...fresh, source: { ...fresh.source, cacheState: 'stale', reason: 'PROVIDER_UNAVAILABLE' } },
    { ...fresh, status: 'missing', value: null },
    unavailableQuote(587, 'PROVIDER_UNAVAILABLE'),
    { ...fresh, value: 0.004 },
    { ...fresh, value: 0.0000001 },
    { ...fresh, value: 0 },
  ]
  // Synthetic bridge replies only, not live engine/provider results.
  await page.addInitScript(values => {
    let index = 0
    window.fitlabProviders = { ssoStatus: async () => ({ status: 'disconnected', reason: 'HOST_UNAVAILABLE' }),
      marketQuote: async typeId => { if (typeId !== 587) throw Error('wrong fixture'); return values[index++] } }
  }, quotes)
  await page.goto('/#library')
  await page.locator('.library-row').first().click()
  const before = await page.locator('.inspector').innerText()
  for (const q of quotes) {
    const price = await openPrice(page)
    await expect(price).toHaveAttribute('data-cache-state', q.source.cacheState)
    await expect(price).toHaveText(q.status === 'available' ? `参考估价 · ${q.value === 0 ? '0' : q.value! < 0.01 ? '<0.01' : '1,234.5'} ISK`
      : q.status === 'missing' ? '参考估价 · 暂无报价' : '参考估价 · 暂不可用')
    if (q.status === 'available' || q.status === 'missing') {
      await expect(price).toHaveAttribute('title', /ESI Tranquility.*单件.*2026/)
      await expect(page.locator('#info-price-source')).toContainText('ESI Tranquility')
      await expect(page.locator('#info-price-source')).toContainText('2026')
    }
    if (q.source.cacheState === 'stale') await expect(price).toHaveAttribute('title', /过期缓存.*价格来源读取失败/)
    expect(await page.locator('.inspector').innerText()).toBe(before)
    await page.keyboard.press('Escape')
  }
})

test('real Electron main/preload keeps providers disconnected and the GUI profile isolated', async ({ baseURL }) => {
  if (!baseURL) throw new Error('The Electron test requires a configured Playwright baseURL')
  const fixtureRoot = mkdtempSync(join(tmpdir(), 'newfitlab-provider-fixture-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE
  delete env.FITLAB_MARKET_CONSENT
  delete env.FITLAB_ENGINE_DLL
  env.FITLAB_GUI_DATA_ROOT = fixtureRoot
  env.FITLAB_ENGINE_EXECUTABLE = '__unavailable_provider_test_engine__'
  env.FITLAB_DEV_URL = baseURL
  let app = await _electron.launch({ args: ['.'], env })
  try {
    expect(await app.evaluate(({ app }) => ({ userData: app.getPath('userData'), sessionData: app.getPath('sessionData') })))
      .toEqual({ userData: join(fixtureRoot, 'newfitlab-gui'), sessionData: join(fixtureRoot, 'newfitlab-gui') })
    const page = await app.firstWindow()
    await waitForDesktopApplication(page, baseURL)
    const result = await page.evaluate(async () => ({
      keys: Object.keys(window.fitlabProviders!), sso: await window.fitlabProviders!.ssoStatus(),
      quote: await window.fitlabProviders!.marketQuote(587),
      invalid: await window.fitlabProviders!.marketQuote('https://evil.test' as unknown as number),
      node: typeof (globalThis as Record<string, unknown>).require, process: typeof (globalThis as Record<string, unknown>).process,
    }))
    expect(result.keys).toEqual(['ssoStatus', 'marketQuote'])
    expect(result.sso).toMatchObject({ status: 'disconnected', reason: 'HOST_UNAVAILABLE', needsUserIssue: 39 })
    expect(result.quote).toMatchObject({ status: 'disconnected', value: null, source: { reason: 'CONSENT_REQUIRED', fetchedAt: null } })
    expect(result.invalid).toEqual({ ok: false, code: 'INVALID_REQUEST' })
    expect(result.node).toBe('undefined'); expect(result.process).toBe('undefined')
    const accountState = await page.evaluate(async () => ({ keys: Object.keys(window.fitlabAccounts!),
      value: await window.fitlabAccounts!.status(), login: await window.fitlabAccounts!.login() }))
    expect(accountState.keys).toEqual(['status', 'login', 'sync', 'forget', 'startup', 'market'])
    expect(accountState.value).toMatchObject({ characters: [], marketEnabled: false, hostAvailable: false })
    expect(accountState.login).toMatchObject({ code: 'HOST_UNAVAILABLE', characters: [] })
    await page.locator('.utility-navigation a[aria-haspopup=dialog]').first().click()
    await page.locator('[data-provider-settings]').click()
    await expect(page.locator('[data-account-login]')).toBeDisabled()
    await expect(page.locator('[data-market-enabled]')).not.toBeChecked()
    await page.locator('[data-market-enabled]').click()
    await expect(page.locator('[data-market-enabled]')).toBeChecked()
    await page.keyboard.press('Escape')
    const saved = { 'newfitlab.gui.characters.v1': JSON.stringify({ characters: [], folders: [] }),
      'newfitlab.gui.fixture-drafts.v1': '{}', 'fitlab-language': 'zh-CN', 'fitlab-theme': 'dark' }
    await page.evaluate(values => { for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value) }, saved)
    await app.close()
    app = await _electron.launch({ args: ['.'], env })
    const reopened = await app.firstWindow()
    await waitForDesktopApplication(reopened, baseURL)
    expect(await reopened.evaluate(keys => Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])), Object.keys(saved))).toEqual(saved)
    expect(await reopened.evaluate(() => window.fitlabAccounts!.status())).toMatchObject({ marketEnabled: true })
    await reopened.evaluate(() => window.fitlabAccounts!.market(false))
    expect(await reopened.evaluate(() => window.fitlabProviders!.marketQuote(587))).toMatchObject({ status: 'disconnected', value: null })
  } finally { await app.close(); rmSync(fixtureRoot, { recursive: true, force: true }) }
})

test('malformed/rejected bridge never exposes diagnostics or source-free prices', async ({ page }) => {
  await page.addInitScript(() => {
    window.fitlabProviders = {
      marketQuote: async () => ({ typeId: 587, value: 0, status: 'available' }),
      ssoStatus: async () => { throw Error('private diagnostic') },
    }
  })
  await page.goto('/#library')
  await page.locator('.library-row').first().click()
  await expect(await openPrice(page)).toHaveText('参考估价 · 暂不可用')
  await page.keyboard.press('Escape')
  await page.goto('/#characters')
  await page.getByRole('button', { name: '新增角色或文件夹' }).click()
  await page.getByRole('menuitem', { name: '从 EVE 官网导入', exact: true }).click()
  await expect(page.locator('#character-status')).toHaveText('账号操作失败，未导入技能，现有配置保持不变。')
  await expect(page.locator('body')).not.toContainText('private diagnostic')
})
