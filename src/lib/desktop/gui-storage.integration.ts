import { expect as ui } from '@playwright/test'
import { fixtureElectron as _electron } from '../../../tests/helpers/fixture-electron'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { cleanupActiveOwnedElectron, runOwnedElectron, type TeardownRecord } from '../../../tests/helpers/owned-electron'
import { t } from '../i18n/keyed/messages'

afterEach(cleanupActiveOwnedElectron)

it('sandboxed desktop Settings resolves and opens only its isolated configured GUI folder', async () => {
  const output = resolve(process.env.FITLAB_LOCAL_TEMP ?? 'output')
  if (process.platform === 'win32' && !/^D:[\\/]/i.test(output)) throw new Error('GUI storage fixture requires approved D: output')
  mkdirSync(output, { recursive: true })
  const fixtureRoot = mkdtempSync(join(output, 'gui-storage-native-'))
  const configured = join(fixtureRoot, 'newfitlab-gui')
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_DEV_URL; delete env.FITLAB_MARKET_CONSENT
  env.FITLAB_GUI_DATA_ROOT = fixtureRoot
  const records: TeardownRecord[] = []
  await runOwnedElectron(() => _electron.launch({ args: ['.'], env }), async app => {
    // Exercise the real main/preload wiring. Stub only the OS boundary; never launch Explorer.
    const settings = await app.evaluate(({ app, shell, BrowserWindow }) => {
      const paths: string[] = []
      Object.assign(globalThis, { guiStorageOpenPaths: paths })
      shell.openPath = async path => { paths.push(path); return paths.length === 1 ? '' : 'synthetic OS refusal' }
      const contents = BrowserWindow.getAllWindows()[0]!.webContents as unknown as { getLastWebPreferences(): Record<string, unknown> }
      const { sandbox, contextIsolation, nodeIntegration } = contents.getLastWebPreferences()
      return { userData: app.getPath('userData'), sessionData: app.getPath('sessionData'), sandbox, contextIsolation, nodeIntegration }
    })
    expect(settings).toEqual({ userData: configured, sessionData: configured, sandbox: true, contextIsolation: true, nodeIntegration: false })
    const page = await app.firstWindow()
    await page.waitForURL(/\/dist\/desktop\.html(?:#.*)?$/)
    await page.evaluate(() => localStorage.setItem('fitlab-language', 'zh-CN'))
    await page.reload()
    expect(await page.evaluate(() => ({ keys: Object.keys(window.fitlabGuiStorage ?? {}).sort(),
      node: typeof (globalThis as Record<string, unknown>).require }))).toEqual({ keys: ['location', 'openFolder'], node: 'undefined' })
    const before = await page.evaluate(() => ({ ...localStorage }))
    await page.getByRole('link', { name: t('zh-CN', 'header.settings'), exact: true }).click()
    await ui(page.locator('#storage-directory')).toHaveValue(configured)
    const opened = () => app.evaluate(() => (globalThis as unknown as { guiStorageOpenPaths: string[] }).guiStorageOpenPaths)
    expect(await opened()).toEqual([])
    const button = page.locator('#storage-open'), status = page.locator('#storage-status')
    await button.press('Enter')
    await ui(status).toHaveText(t('zh-CN', 'settings.storage.openAccepted'))
    await button.click()
    await ui(status).toHaveText(t('zh-CN', 'settings.storage.openFailed'))
    expect(await opened()).toEqual([configured, configured])
    expect(await page.evaluate(() => ({ ...localStorage }))).toEqual(before)
    await page.keyboard.press('Escape')
    await ui(page.getByRole('link', { name: t('zh-CN', 'header.settings'), exact: true })).toBeFocused()
  }, { onRecord: record => records.push(record) })
  expect(records).toHaveLength(1)
  expect(records[0]).toMatchObject({ bodyFailed: false, forced: false, exitObserved: true, exitCode: 0, cleanupErrors: [] })
})
