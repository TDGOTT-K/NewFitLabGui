import { expect, test, type Page } from '@playwright/test'
import { fixtureElectron as _electron } from '../helpers/fixture-electron'
import { desktopDevEntry, waitForDesktopApplication } from '../helpers/desktop-startup'
import { readFileSync } from 'node:fs'

const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
type DesktopWindow = Window & { fitlabExternal: { open(destination: 'website' | 'email'): Promise<boolean> } }
type LinkResult = boolean | 'reject'
type DeferredLinkWindow = DesktopWindow & {
  aboutLinkRequests: { destination: 'website' | 'email'; settle(result: LinkResult): void }[]
}

async function deferAboutLinks(page: Page) {
  await page.evaluate(() => {
    const fixture = window as unknown as DeferredLinkWindow
    fixture.aboutLinkRequests = []
    fixture.fitlabExternal = {
      open: destination => new Promise<boolean>((resolve, reject) => {
        fixture.aboutLinkRequests.push({
          destination,
          settle: result => result === 'reject' ? reject(new Error('synthetic private diagnostics')) : resolve(result),
        })
      }),
    }
    // This fixture exercises result ordering only. Prevent any real launch even if a link handler regresses.
    window.addEventListener('click', event => {
      if (event.target instanceof Element && event.target.closest('#flow-dialog a[href]')) event.preventDefault()
    })
  })
  return {
    destinations: () => page.evaluate(() => (window as unknown as DeferredLinkWindow).aboutLinkRequests.map(request => request.destination)),
    settle: (index: number, result: LinkResult) => page.evaluate(async ({ index, result }) => {
      const request = (window as unknown as DeferredLinkWindow).aboutLinkRequests[index]
      if (!request) throw new Error('Expected a pending About link request')
      request.settle(result)
      // Allow the awaited result and the resulting Svelte render to settle before checking for no feedback.
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    }, { index, result }),
  }
}

const address = 'TYDiRLFWukWdHpiZKQdGLoX7ivH2PFtPBS'

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'new', 'About interactions target the new UI')
  await page.goto('/#library')
})

test('opens above the current fit, wraps keyboard focus and returns focus on close/Escape', async ({ page }) => {
  await page.locator('.library-row').click()
  const about = page.getByRole('link', { name: '开发者介绍', exact: true })
  await about.focus()
  await about.press('Enter')
  const dialog = page.getByRole('dialog', { name: '开发者介绍', exact: true })
  const close = dialog.getByRole('button', { name: '关闭', exact: true })
  await expect(dialog).toBeVisible()
  await expect(page.locator('#flow-dialog')).toHaveCount(1)
  await expect(page).toHaveURL(/#fitting$/)
  await expect(close).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(dialog.getByRole('link', { name: /官网下载/ })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(dialog.getByRole('link', { name: 'wzx2377951590@gmail.com', exact: true })).toBeFocused()
  await close.focus()
  await page.keyboard.press('Shift+Tab')
  await expect(page.locator('#developer-play-game')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(close).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).not.toBeVisible()
  await expect(about).toBeFocused()
  await expect(page.locator('#editor-page')).toBeVisible()
  await about.click()
  await close.click()
  await expect(dialog).not.toBeVisible()
  await expect(about).toBeFocused()
  await page.getByRole('link', { name: '设置', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '设置', exact: true })).toBeVisible()
  await expect(page.locator('#flow-dialog')).toHaveCount(1)
})

test('reopening after Escape or close always starts at the introduction', async ({ page }) => {
  const about = page.getByRole('link', { name: '开发者介绍', exact: true })
  const dialog = page.getByRole('dialog', { name: '开发者介绍', exact: true })
  const body = page.locator('#flow-dialog .flow-body')
  for (const closeWithEscape of [true, false]) {
    await about.click()
    await page.locator('#developer-play-game').scrollIntoViewIfNeeded()
    expect(await body.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
    if (closeWithEscape) await page.keyboard.press('Escape')
    else await dialog.getByRole('button', { name: '关闭', exact: true }).click()
    await expect(dialog).not.toBeVisible()
    await about.click()
    expect(await body.evaluate(element => element.scrollTop)).toBe(0)
    await expect(page.locator('#developer-version')).toBeInViewport()
    await expect(dialog.getByRole('heading', { name: '深海的鱼', exact: true })).toBeInViewport()
    await expect(dialog.getByRole('button', { name: '关闭', exact: true })).toBeFocused()
    await page.keyboard.press('Escape')
  }
})

test('preserves attribution, public links, QR and read-only address with actual GUI version', async ({ page }) => {
  await page.getByRole('link', { name: '开发者介绍', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '开发者介绍', exact: true })
  await expect(dialog.getByRole('heading', { name: '深海的鱼', exact: true })).toBeVisible()
  await expect(dialog).toContainText('EVE 游戏 ID · ImFishMan')
  await expect(dialog).toContainText('2377951590')
  await expect(dialog).toContainText('GPT-6-Astra')
  await expect(dialog).toContainText('USDT · TRON（TRC20）')
  await expect(page.locator('#developer-version')).toHaveText(`EVE FitLab · v${version}`)
  await expect(dialog.getByRole('link', { name: /官网下载/ })).toHaveAttribute('href', 'https://imfishman.com/')
  await expect(dialog.getByRole('link', { name: 'wzx2377951590@gmail.com', exact: true }))
    .toHaveAttribute('href', 'mailto:wzx2377951590@gmail.com')
  await expect(page.locator('#developer-address')).toHaveValue(address)
  await expect(page.locator('#developer-address')).toHaveAttribute('readonly', '')
  const qr = dialog.getByRole('img', { name: '深海的鱼的 TRON 赞助地址二维码' })
  await expect(qr).toHaveAttribute('src', 'developer-tron-qr.png')
  await expect.poll(() => qr.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true)
})

test('copies the exact public address and safely selects it when clipboard is blocked', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.getByRole('link', { name: '开发者介绍', exact: true }).click()
  await page.locator('#copy-developer-address').click()
  await expect(page.locator('#developer-copy-status')).toHaveText('已复制')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(address)
  await page.evaluate(() => Object.defineProperty(navigator.clipboard, 'writeText', {
    value: async () => { throw new Error('Clipboard denied') },
  }))
  await page.locator('#copy-developer-address').click()
  await expect(page.locator('#developer-copy-status')).toHaveText('已选中地址，请手动复制')
  await expect(page.locator('#developer-address')).toBeFocused()
  expect(await page.locator('#developer-address').evaluate((input: HTMLInputElement) =>
    input.value.slice(input.selectionStart!, input.selectionEnd!))).toBe(address)
  await page.keyboard.press('Escape')
  await page.getByRole('link', { name: '开发者介绍', exact: true }).click()
  await expect(page.locator('#developer-copy-status')).toBeEmpty()
})

test('browser-only links never navigate, request external URLs or open popups', async ({ page, context }) => {
  const requests: string[] = []
  page.on('request', request => { if (/^(https:|mailto:)/.test(request.url())) requests.push(request.url()) })
  await page.getByRole('link', { name: '开发者介绍', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '开发者介绍', exact: true })
  for (const link of [dialog.getByRole('link', { name: /官网下载/ }),
    dialog.getByRole('link', { name: 'wzx2377951590@gmail.com', exact: true })]) {
    await link.click()
    await expect(page.locator('#flow-error')).toContainText('请在桌面版打开')
    await expect(page).toHaveURL(/#library$/)
    expect(context.pages()).toHaveLength(1)
    await expect(dialog).toBeVisible()
  }
  expect(requests).toEqual([])
})

test('delegates only named destinations and keeps bridge errors inside the dialog', async ({ page, context }) => {
  const destinations: string[] = []
  await page.exposeFunction('recordAboutDestination', (destination: string) => { destinations.push(destination); return true })
  await page.evaluate(() => {
    ;(window as unknown as DesktopWindow).fitlabExternal = { open: destination => (window as unknown as {
      recordAboutDestination: (value: string) => Promise<boolean>
    }).recordAboutDestination(destination) }
  })
  await page.getByRole('link', { name: '开发者介绍', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '开发者介绍', exact: true })
  await dialog.getByRole('link', { name: /官网下载/ }).click()
  await dialog.getByRole('link', { name: 'wzx2377951590@gmail.com', exact: true }).click()
  expect(destinations).toEqual(['website', 'email'])
  await expect(page.locator('#flow-error')).toBeEmpty()
  await page.evaluate(() => { (window as unknown as DesktopWindow).fitlabExternal = { open: async () => { throw new Error('private diagnostics') } } })
  await dialog.getByRole('link', { name: /官网下载/ }).click()
  await expect(page.locator('#flow-error')).toContainText('外部链接暂不可用')
  await expect(dialog).not.toContainText('private diagnostics')
  expect(context.pages()).toHaveLength(1)
  await expect(page).toHaveURL(/#library$/)
})

for (const closeWith of ['Escape', 'button', 'Settings'] as const) {
  test(`retires delayed About link feedback on ${closeWith} and preserves focus`, async ({ page }) => {
    const links = await deferAboutLinks(page)
    const about = page.getByRole('link', { name: '开发者介绍', exact: true })
    const dialog = page.getByRole('dialog', { name: '开发者介绍', exact: true })
    const close = dialog.getByRole('button', { name: '关闭', exact: true })
    const status = dialog.locator('#flow-error')
    await about.click()
    await dialog.getByRole('link', { name: /官网下载/ }).press('Enter')
    expect(await links.destinations()).toEqual(['website'])
    if (closeWith === 'button') await close.click()
    else await page.keyboard.press('Escape')
    await expect(about).toBeFocused()

    if (closeWith === 'Settings') {
      await page.getByRole('link', { name: '设置', exact: true }).click()
      const settings = page.getByRole('dialog', { name: '设置', exact: true })
      await expect(dialog).toHaveCount(0)
      const settingsClose = settings.getByRole('button', { name: '关闭', exact: true })
      await expect(settingsClose).toBeFocused()
      await links.settle(0, 'reject')
      await expect(settingsClose).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(settings).not.toBeVisible()
    }
    await about.press('Enter')
    await expect(close).toBeFocused()
    if (closeWith !== 'Settings') await links.settle(0, closeWith === 'Escape' ? false : 'reject')
    await expect(status).toBeEmpty()
    await expect(close).toBeFocused()
    await expect(page).toHaveURL(/#library$/)
  })
}

test('only the latest About link activation can publish feedback', async ({ page, context }) => {
  const links = await deferAboutLinks(page)
  await page.getByRole('link', { name: '开发者介绍', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '开发者介绍', exact: true })
  const website = dialog.getByRole('link', { name: /官网下载/ })
  const email = dialog.getByRole('link', { name: 'wzx2377951590@gmail.com', exact: true })
  const status = dialog.locator('#flow-error')

  await website.click()
  await email.press('Enter')
  await links.settle(1, true)
  await links.settle(0, 'reject')
  await expect(status).toBeEmpty()
  await expect(email).toBeFocused()

  await website.click()
  await email.press('Enter')
  await links.settle(2, false)
  await expect(status).toBeEmpty()
  await links.settle(3, false)
  await expect(status).toContainText('外部链接暂不可用')

  await website.click()
  await email.press('Enter')
  await links.settle(5, 'reject')
  await expect(status).toContainText('外部链接暂不可用')
  await links.settle(4, true)
  await expect(status).toContainText('外部链接暂不可用')
  await expect(dialog).not.toContainText('synthetic private diagnostics')
  await expect(email).toBeFocused()
  expect(await links.destinations()).toEqual(['website', 'email', 'website', 'email', 'website', 'email'])
  expect(context.pages()).toHaveLength(1)
  await expect(page).toHaveURL(/#library$/)
  await page.evaluate(async () => {
    const path = '/src/lib/settings/language.svelte.ts'
    const { language } = await import(/* @vite-ignore */ path)
    language.set('en')
  })
  await expect(page.locator('#flow-error')).toHaveText('External links unavailable; open in the desktop app or copy the link manually.')
  await expect(page.getByRole('dialog', { name: 'About the developer', exact: true })
    .getByRole('link', { name: 'wzx2377951590@gmail.com', exact: true })).toBeFocused()
})

test('a replaced About link bridge cannot publish its former request failure', async ({ page }) => {
  const links = await deferAboutLinks(page)
  await page.getByRole('link', { name: '开发者介绍', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '开发者介绍', exact: true })
  const website = dialog.getByRole('link', { name: /官网下载/ })
  const status = dialog.locator('#flow-error')
  await website.click()
  await page.evaluate(() => {
    (window as unknown as DesktopWindow).fitlabExternal = { open: async () => false }
  })
  await links.settle(0, false)
  await expect(status).toBeEmpty()
  await expect(website).toBeFocused()
  await website.press('Enter')
  await expect(status).toContainText('外部链接暂不可用')
})

test('about and the unavailable game entry leave an unsaved character and storage untouched', async ({ page }) => {
  await page.getByRole('link', { name: '角色管理', exact: true }).click()
  await page.getByRole('button', { name: '新增角色或文件夹' }).click()
  await page.getByRole('menuitem', { name: '新建自定义角色', exact: true }).click()
  await page.getByRole('textbox', { name: '角色名称', exact: true }).fill('介绍测试草稿')
  await page.getByRole('button', { name: '创建', exact: true }).click()
  const before = await page.evaluate(() => ({ ...localStorage }))
  await page.getByRole('link', { name: '开发者介绍', exact: true }).click()
  await expect(page.locator('dialog[open]')).toHaveCount(1)
  await page.locator('#developer-play-game').click()
  await expect(page.locator('#flow-error')).toContainText('小游戏尚未接入')
  await expect(page.getByRole('dialog', { name: '开发者介绍', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/#characters$/)
  await expect(page.getByRole('button', { name: '保存修改', exact: true })).toBeEnabled()
  expect(await page.evaluate(() => ({ ...localStorage }))).toEqual(before)
})

test('real sandboxed Electron preload opens only fixed shell links without renderer navigation', async ({ baseURL }) => {
  if (!baseURL) throw new Error('The Electron test requires a configured Playwright baseURL')
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const fixtureRoot = mkdtempSync(join(tmpdir(), 'newfitlab-about-fixture-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE
  env.FITLAB_DEV_URL = baseURL
  env.FITLAB_ENGINE_EXECUTABLE = '__unavailable_about_test_engine__'
  delete env.FITLAB_ENGINE_DLL
  delete env.FITLAB_MARKET_CONSENT
  env.FITLAB_GUI_DATA_ROOT = fixtureRoot
  const app = await _electron.launch({ args: ['.'], env })
  try {
    await app.evaluate(({ shell }) => {
      const urls: string[] = []
      Object.assign(globalThis, { aboutShellUrls: urls })
      shell.openExternal = async url => { urls.push(url) }
    })
    const page = await app.firstWindow()
    await waitForDesktopApplication(page, baseURL)
    await page.getByRole('link', { name: '开发者介绍', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '开发者介绍', exact: true })
    await dialog.getByRole('link', { name: /官网下载/ }).click()
    await dialog.getByRole('link', { name: 'wzx2377951590@gmail.com', exact: true }).click()
    await expect.poll(() => app.evaluate(() => (globalThis as unknown as { aboutShellUrls: string[] }).aboutShellUrls))
      .toEqual(['https://imfishman.com/', 'mailto:wzx2377951590@gmail.com'])
    expect(await page.evaluate(() => (window as unknown as DesktopWindow).fitlabExternal.open('file:///C:/private' as 'website'))).toBe(false)
    await expect(page).toHaveURL(desktopDevEntry(baseURL))
    expect(app.windows()).toHaveLength(1)
    expect(await page.evaluate(() => ({ node: typeof (globalThis as Record<string, unknown>).require,
      process: typeof (globalThis as Record<string, unknown>).process }))).toEqual({ node: 'undefined', process: 'undefined' })
    await page.keyboard.press('Escape')
    await expect(page.getByRole('link', { name: '开发者介绍', exact: true })).toBeFocused()
  } finally { await app.close(); rmSync(fixtureRoot, { recursive: true, force: true }) }
})
