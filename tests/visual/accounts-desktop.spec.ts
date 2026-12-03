import { expect, test } from '@playwright/test'
import { fixtureElectron as _electron } from '../helpers/fixture-electron'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { waitForDesktopApplication } from '../helpers/desktop-startup'

test('real Electron safeStorage protects synthetic tokens across restart with metadata-only preload', async ({ baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== 'new', 'New desktop account boundary')
  if (!baseURL) throw new Error('The Electron test requires a configured Playwright baseURL')
  const directory = mkdtempSync(join(tmpdir(), 'gui-dpapi-synthetic-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_ENGINE_DLL; delete env.FITLAB_MARKET_CONSENT
  env.FITLAB_GUI_DATA_ROOT = directory
  env.FITLAB_ENGINE_EXECUTABLE = '__unavailable_account_test_engine__'
  env.FITLAB_DEV_URL = baseURL
  let app = await _electron.launch({ args: ['.'], env })
  try {
    await waitForDesktopApplication(await app.firstWindow(), baseURL)
    const result = await app.evaluate(async ({ app, safeStorage }, modulePath) => {
      const { Accounts } = process.mainModule!.require(modulePath)
      const token = { characterId: 90000001, name: 'Synthetic DPAPI Pilot', lastSync: null,
        accessToken: 'synthetic-access-never-on-disk', refreshToken: 'synthetic-refresh-before-rotation', expiresAt: 0 }
      const oauth = {
        login: async () => token,
        refresh: async (_old: string, rotated: (value: string) => Promise<void>) => {
          await rotated('synthetic-refresh-after-rotation')
          return { ...token, refreshToken: 'synthetic-refresh-after-rotation', expiresAt: Date.now() + 3600000 }
        }, revoke: async () => {}, dispose: () => {},
      }
      const accounts = new Accounts(app.getPath('userData'), safeStorage, oauth, { enabled: false })
      const login = await accounts.login()
      const available = safeStorage.isEncryptionAvailable() && safeStorage.getSelectedStorageBackend?.() !== 'basic_text'
      if (available) await accounts.refresh(90000001)
      accounts.dispose()
      return { available, login }
    }, resolve('desktop/accounts.cjs'))
    // The required Windows gate must exercise actual DPAPI, never a plaintext mock.
    expect(result.available).toBe(true)
    expect(result.login).toMatchObject({ characters: [{ characterId: 90000001, name: 'Synthetic DPAPI Pilot', lastSync: null }], startupSyncIds: [] })
    const disk = readFileSync(join(directory, 'newfitlab-gui', 'eve-accounts.v1.json'), 'utf8')
    expect(disk).not.toContain('synthetic-refresh'); expect(disk).not.toContain('synthetic-access')
    await app.close()
    app = await _electron.launch({ args: ['.'], env })
    const page = await app.firstWindow()
    await waitForDesktopApplication(page, baseURL)
    const snapshot = await page.evaluate(() => window.fitlabAccounts!.status())
    expect(snapshot).toMatchObject({ characters: [{ characterId: 90000001, name: 'Synthetic DPAPI Pilot', lastSync: null }], startupSyncIds: [], code: null })
    expect(JSON.stringify(snapshot)).not.toContain('Token')
    await page.locator('.utility-navigation a[aria-haspopup=dialog]').first().click()
    await page.locator('[data-provider-settings]').click()
    await expect(page.locator('[data-character-id="90000001"] h4')).toHaveText('Synthetic DPAPI Pilot')
    await expect(page.locator('[data-account-login]')).toBeDisabled()
    await page.locator('[data-character-id="90000001"] input').click()
    await expect(page.locator('[data-character-id="90000001"] input')).toBeChecked()
    await page.getByRole('button', { name: '立即同步技能', exact: true }).click()
    await expect(page.locator('[data-account-status]')).toContainText('Host 认证技能契约（#39）')
    expect(await page.evaluate(() => ({ ...localStorage }))).not.toHaveProperty('refreshToken')
    // Forget/revoke with a synthetic provider in main; never contact live SSO even with a fake token.
    const forgotten = await app.evaluate(async ({ app, safeStorage }, modulePath) => {
      const { Accounts } = process.mainModule!.require(modulePath)
      let calls = 0
      const accounts = new Accounts(app.getPath('userData'), safeStorage, {
        revoke: async () => { calls++ }, dispose: () => {},
      }, { enabled: false })
      const value = await accounts.run('forget', { characterId: 90000001 })
      return { value, calls }
    }, resolve('desktop/accounts.cjs'))
    expect(forgotten).toMatchObject({ value: { characters: [], code: null }, calls: 1 })
    expect(JSON.parse(readFileSync(join(directory, 'newfitlab-gui', 'eve-accounts.v1.json'), 'utf8')).entries).toEqual([])
  } finally { await app.close(); rmSync(directory, { recursive: true, force: true }) }
})
