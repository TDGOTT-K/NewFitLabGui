import { expect, test } from '@playwright/test'
import { fixtureElectron as _electron } from '../helpers/fixture-electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { waitForDesktopApplication } from '../helpers/desktop-startup'

type DesktopWindow = Window & { fitlabWindow: { minimize(): void; toggleMaximize(): void; close(): void } }

test('real Electron window controls leave the drag region and change window state', async ({ baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== 'new', 'Desktop window controls target the new Electron shell')
  if (!baseURL) throw new Error('The Electron test requires a configured Playwright baseURL')
  const fixtureRoot = mkdtempSync(join(tmpdir(), 'newfitlab-window-controls-'))
  const env = Object.fromEntries(Object.entries(process.env)
    .filter((entry): entry is [string, string] => entry[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE
  delete env.FITLAB_ENGINE_DLL
  delete env.FITLAB_MARKET_CONSENT
  env.FITLAB_DEV_URL = baseURL
  env.FITLAB_ENGINE_EXECUTABLE = '__unavailable_window_controls_test_engine__'
  env.FITLAB_GUI_DATA_ROOT = fixtureRoot
  const app = await _electron.launch({ args: ['.'], env })
  try {
    const page = await app.firstWindow()
    await waitForDesktopApplication(page, baseURL)

    const controls = page.locator('.web-window-controls')
    await expect(controls).toBeVisible()
    await expect(controls.getByRole('button')).toHaveCount(3)
    expect(await page.locator('header').evaluate(element => getComputedStyle(element).getPropertyValue('-webkit-app-region')))
      .toBe('drag')
    expect(await page.locator('header .brand').evaluate(element => getComputedStyle(element).getPropertyValue('-webkit-app-region')))
      .toBe('drag')
    expect(await page.locator('header a, header .head-actions button').evaluateAll(elements =>
      elements.every(element => getComputedStyle(element).getPropertyValue('-webkit-app-region') === 'no-drag')))
      .toBe(true)
    expect(await controls.evaluate(element => getComputedStyle(element).getPropertyValue('-webkit-app-region')))
      .toBe('no-drag')
    expect(await controls.getByRole('button').evaluateAll(buttons =>
      buttons.map(button => getComputedStyle(button).getPropertyValue('-webkit-app-region'))))
      .toEqual(['no-drag', 'no-drag', 'no-drag'])
    expect(await page.evaluate(() => ({ bridge: Object.keys((window as unknown as DesktopWindow).fitlabWindow),
      node: typeof (globalThis as Record<string, unknown>).require,
      process: typeof (globalThis as Record<string, unknown>).process })))
      .toEqual({ bridge: ['minimize', 'toggleMaximize', 'close'], node: 'undefined', process: 'undefined' })

    const windowState = () => app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0]
      return { minimized: window.isMinimized(), maximized: window.isMaximized() }
    })
    await expect.poll(windowState).toEqual({ minimized: false, maximized: false })

    await controls.getByRole('button').nth(1).click()
    await expect.poll(windowState).toMatchObject({ maximized: true })
    await controls.getByRole('button').nth(1).click()
    await expect.poll(windowState).toMatchObject({ maximized: false })

    await controls.getByRole('button').nth(0).click()
    await expect.poll(windowState).toMatchObject({ minimized: true })
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].restore())
    await expect.poll(windowState).toMatchObject({ minimized: false })

    await Promise.all([page.waitForEvent('close'), controls.getByRole('button').nth(2).click()])
    await expect.poll(() => app.windows()).toHaveLength(0)
  } finally {
    await app.close().catch(() => {})
    rmSync(fixtureRoot, { recursive: true, force: true })
  }
})
