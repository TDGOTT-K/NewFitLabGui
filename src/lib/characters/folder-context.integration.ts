import { expect as browserExpect } from '@playwright/test'
import { fixtureElectron as _electron } from '../../../tests/helpers/fixture-electron'
import { afterEach, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { CHARACTER_KEY, type CharacterStorage } from './model'
import { assertMenuCancellation, folderContextFixture, folderMenu, folderRaw, folderSummary, openFolderMenu } from '../../../tests/helpers/character-folder-context'
import { cleanupActiveOwnedElectron, runOwnedElectron, type TeardownRecord } from '../../../tests/helpers/owned-electron'

afterEach(cleanupActiveOwnedElectron)
it('native folder menu cancellation and explicit New-here Save retain independent data across fresh main restart', async () => {
  const base = process.env.FITLAB_CHARACTER_FOLDER_MENU_EVIDENCE ?? 'output'
  mkdirSync(base, { recursive: true })
  const evidence = mkdtempSync(resolve(base, 'character-folder-menu-native-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_DEV_URL; delete env.FITLAB_MARKET_CONSENT
  env.FITLAB_GUI_DATA_ROOT = join(evidence, 'synthetic-profile')
  const launch = () => _electron.launch({ args: ['.'], env }), records: TeardownRecord[] = []
  let saved: CharacterStorage | undefined, fits: unknown, preferences: unknown, failure: unknown
  try {
    await runOwnedElectron(launch, async app => {
      const page = await app.firstWindow(); await page.waitForURL(/\/dist\/desktop\.html(?:#.*)?$/)
      await page.route('https://images.evetech.net/**', route => route.abort())
      await page.evaluate(({ key, fixture }) => {
        localStorage.setItem('fitlab-language', 'zh-CN'); localStorage.setItem('fitlab.theme', 'dark')
        localStorage.setItem(key, JSON.stringify(fixture))
      }, { key: CHARACTER_KEY, fixture: folderContextFixture })
      await page.reload(); await page.locator('a[href="#characters"]').first().click()
      await browserExpect(folderSummary(page)).toBeVisible()
      fits = await page.evaluate(() => window.fitlabPersonalFits!.list())
      await assertMenuCancellation(page); await assertMenuCancellation(page, true)
      const before = await folderRaw(page)
      await openFolderMenu(page, 'other-folder'); await folderMenu(page).getByRole('menuitem', { name: '重命名文件夹', exact: true }).click()
      await browserExpect(page.locator('.character-action-dialog[open] input')).toHaveValue('Other Folder')
      await page.keyboard.press('Escape'); expect(await folderRaw(page)).toBe(before)
      await openFolderMenu(page); await folderMenu(page).getByRole('menuitem', { name: '在此新建角色', exact: true }).click()
      await page.locator('.character-action-dialog[open] input').fill('Native Folder Child'); await page.keyboard.press('Enter')
      expect(await folderRaw(page)).toBe(before)
      await page.locator('#character-save').click()
      await browserExpect(page.locator('.character-edit-footer')).toHaveCount(0)
      saved = JSON.parse((await folderRaw(page))!) as CharacterStorage
      expect(saved.characters.slice(0, 2)).toEqual(folderContextFixture.characters)
      expect(saved.characters[2]).toMatchObject({ name: 'Native Folder Child', folder: 'fixture-folder', profile: { defaultLevel: 0, levels: {} } })
      expect(saved.folders).toEqual(folderContextFixture.folders)
      expect(await page.evaluate(() => window.fitlabPersonalFits!.list())).toEqual(fits)
      await page.screenshot({ path: join(evidence, 'explicit-save.png') })
    }, { onRecord: record => records.push(record) })
    await runOwnedElectron(launch, async app => {
      const page = await app.firstWindow(); await page.waitForURL(/\/dist\/desktop\.html(?:#.*)?$/)
      expect(JSON.parse((await folderRaw(page))!)).toEqual(saved)
      expect(await page.evaluate(() => window.fitlabPersonalFits!.list())).toEqual(fits)
      await page.locator('a[href="#characters"]').first().click()
      await browserExpect(folderSummary(page).locator('..')).toContainText('Native Folder Child')
      preferences = await app.evaluate(({ BrowserWindow }) => {
        const contents = BrowserWindow.getAllWindows()[0]!.webContents as unknown as { getLastWebPreferences(): Record<string, unknown> }
        return contents.getLastWebPreferences()
      })
      expect(preferences).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false })
      await assertMenuCancellation(page, true)
      await openFolderMenu(page, 'fixture-folder', 'ContextMenu')
      await page.screenshot({ path: join(evidence, 'fresh-main-menu.png') })
      await page.keyboard.press('Escape')
      await browserExpect(folderSummary(page)).toBeFocused()
    }, { onRecord: record => records.push(record) })
    expect(records).toHaveLength(2); expect(records[0]!.pid).not.toBe(records[1]!.pid)
    for (const record of records) expect(record).toMatchObject({ bodyFailed: false, forced: false, exitObserved: true, exitCode: 0, cleanupErrors: [] })
  } catch (error) { failure = error; throw error }
  finally {
    writeFileSync(join(evidence, 'actual.json'), JSON.stringify({ syntheticOnly: true, fixedHost: JSON.parse(readFileSync('tools/host-artifact-lock.json', 'utf8')),
      saved, fits, preferences, records, error: failure instanceof Error ? failure.stack : null }, null, 2), { flag: 'wx' })
    console.log('Retained native folder-menu originals:', evidence)
  }
})
