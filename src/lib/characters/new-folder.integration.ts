import { expect as browserExpect, type Page } from '@playwright/test'
import { fixtureElectron as _electron } from '../../../tests/helpers/fixture-electron'
import { afterEach, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { CHARACTER_KEY, type CharacterStorage, type GuiCharacter } from './model'
import { t } from '../i18n/keyed/messages'
import { cleanupActiveOwnedElectron, runOwnedElectron, type TeardownRecord } from '../../../tests/helpers/owned-electron'
import { createPersonalFit } from '../../../tests/helpers/create-personal-fit'

afterEach(cleanupActiveOwnedElectron)
it('native selected-folder New and explicit Save survive fresh main restart without changing the saved fit pilot snapshot', async () => {
  const base = process.env.FITLAB_CHARACTER_DESTINATION_EVIDENCE ?? 'output'
  mkdirSync(base, { recursive: true })
  const evidence = mkdtempSync(resolve(base, 'character-destination-native-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_DEV_URL; delete env.FITLAB_MARKET_CONSENT
  const dataRoot = join(evidence, 'synthetic-profile')
  env.FITLAB_GUI_DATA_ROOT = dataRoot
  const records: TeardownRecord[] = []
  const launch = () => _electron.launch({ args: ['.'], env })
  const stored = async (page: Page) => JSON.parse((await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY))!) as CharacterStorage
  const row = (page: Page, id: string) => page.locator(`.character-person[data-id="${id}"]`)
  const profile = { defaultLevel: 0, levels: { 3300: 3 } }
  let alpha: GuiCharacter, child: GuiCharacter, savedLibrary: unknown, characters: CharacterStorage, preferences: unknown, failure: unknown
  async function namePrompt(page: Page, name: string) {
    const input = page.locator('.character-action-dialog[open] input')
    await browserExpect(input).toBeFocused(); await page.keyboard.type(name); await page.keyboard.press('Enter')
  }
  async function saveCharacter(page: Page) {
    await page.locator('#character-save').click()
    await browserExpect(page.locator('#character-status')).toHaveText(t('en', 'characters.saved'))
  }
  async function fitReadback(page: Page) {
    const result = await page.evaluate(() => window.fitlabPersonalFits!.list())
    expect(result.ok).toBe(true); if (!result.ok) throw new Error(result.code)
    expect(result.library.fits).toHaveLength(1)
    expect(result.library.fits[0]).toMatchObject({ characterId: alpha.id, characterName: 'Alpha', request: { skills: profile } })
    return result.library
  }
  try {
    await runOwnedElectron(launch, async app => {
      const page = await app.firstWindow(); await page.waitForURL(/\/dist\/desktop\.html(?:#.*)?$/)
      await page.route('https://images.evetech.net/**', route => route.abort())
      await page.getByRole('link', { name: t('zh-CN', 'header.settings'), exact: true }).click()
      await page.locator('#settings-language').selectOption('en'); await page.keyboard.press('Escape')
      await page.locator('a[href="#characters"]').first().click()
      await page.locator('#character-add').click(); await page.getByRole('menuitem', { name: t('en', 'characters.newCustom'), exact: true }).click()
      await namePrompt(page, 'Alpha')
      await page.locator('#skill-search').fill('Gunnery')
      await page.locator('[data-skill-type-id="3300"] .skill-level-box').nth(2).click()
      await saveCharacter(page)
      alpha = (await stored(page)).characters[0]!
      expect(alpha.profile).toEqual(profile)
      await page.locator('#character-add').click(); await page.getByRole('menuitem', { name: t('en', 'characters.newFolder'), exact: true }).click()
      await namePrompt(page, 'Fixture Folder')
      await row(page, alpha.id).click({ button: 'right' })
      await page.getByRole('menuitem', { name: t('en', 'characters.moveFolder', { name: 'Fixture Folder' }), exact: true }).click()
      alpha = (await stored(page)).characters[0]!
      await page.locator('a[href="#library"]').first().click(); await createPersonalFit(page)
      await page.locator('#pilot').click(); await page.locator(`[data-pilot-id="${alpha.id}"]`).click()
      await page.locator('#save-fit').click(); await browserExpect(page.locator('#save')).toHaveText(t('en', 'personal.saved'))
      savedLibrary = await fitReadback(page)
      await page.locator('a[href="#characters"]').first().click(); await row(page, alpha.id).click()
      const before = await stored(page)
      await page.locator('#character-add').click(); await page.getByRole('menuitem', { name: t('en', 'characters.newCustom'), exact: true }).click()
      await namePrompt(page, 'Folder Child')
      expect(await stored(page)).toEqual(before)
      await saveCharacter(page)
      characters = await stored(page); child = characters.characters[1]!
      expect(child).toMatchObject({ name: 'Folder Child', folder: alpha.folder, profile: { defaultLevel: 0, levels: {} } })
      expect(characters.characters[0]).toEqual(alpha); expect(characters.folders).toEqual(before.folders)
      await row(page, child.id).click({ button: 'right' })
      await page.getByRole('menuitem', { name: t('en', 'characters.edit'), exact: true }).click()
      await page.locator('#skill-search').fill('Gunnery'); await page.locator('[data-skill-type-id="3300"] .skill-level-box').nth(3).click()
      await saveCharacter(page); characters = await stored(page)
      expect(characters.characters[0]).toEqual(alpha)
      expect(characters.characters[1]!.profile).toEqual({ defaultLevel: 0, levels: { 3300: 4 } })
      expect(await fitReadback(page)).toEqual(savedLibrary)
      await page.screenshot({ path: join(evidence, 'explicit-save-before-main-close.png') })
    }, { onRecord: record => records.push(record) })
    await runOwnedElectron(launch, async app => {
      const page = await app.firstWindow(); await page.waitForURL(/\/dist\/desktop\.html(?:#.*)?$/)
      expect(await stored(page)).toEqual(characters); expect(await fitReadback(page)).toEqual(savedLibrary)
      await page.locator('a[href="#characters"]').first().click()
      await browserExpect(page.locator('.character-folder').filter({ hasText: 'Fixture Folder' })).toContainText('Folder Child')
      await browserExpect(row(page, child.id)).toBeVisible()
      preferences = await app.evaluate(({ BrowserWindow }) => {
        const contents = BrowserWindow.getAllWindows()[0]!.webContents as unknown as { getLastWebPreferences(): Record<string, unknown> }
        return contents.getLastWebPreferences()
      })
      expect(preferences).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false })
      expect(JSON.parse(readFileSync(join(dataRoot, 'newfitlab-gui/personal-fits.v1.json'), 'utf8'))).toEqual(savedLibrary)
      await page.screenshot({ path: join(evidence, 'destination-after-fresh-main.png') })
    }, { onRecord: record => records.push(record) })
    expect(records).toHaveLength(2); expect(records[0]!.pid).not.toBe(records[1]!.pid)
    for (const record of records) expect(record).toMatchObject({ bodyFailed: false, forced: false, exitObserved: true, exitCode: 0, cleanupErrors: [] })
  } catch (error) { failure = error; throw error }
  finally {
    writeFileSync(join(evidence, 'actual.json'), JSON.stringify({ syntheticOnly: true, fixedHost: JSON.parse(readFileSync('tools/host-artifact-lock.json', 'utf8')),
      alpha: alpha!, child: child!, characters: characters!, savedLibrary, preferences, records, error: failure instanceof Error ? failure.stack : null }, null, 2), { flag: 'wx' })
    console.log('Retained native character-destination originals:', evidence)
  }
})
