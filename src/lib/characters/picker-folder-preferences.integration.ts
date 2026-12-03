import { expect as ui, type Page } from '@playwright/test'
import { fixtureElectron as _electron } from '../../../tests/helpers/fixture-electron'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { CHARACTER_KEY, type CharacterStorage } from './model'
import { t } from '../i18n/keyed/messages'
import lock from '../../../tools/host-artifact-lock.json'
import { cleanupActiveOwnedElectron, runOwnedElectron, type TeardownRecord } from '../../../tests/helpers/owned-electron'
import { createPersonalFit } from '../../../tests/helpers/create-personal-fit'

afterEach(cleanupActiveOwnedElectron)
it('native picker/Characters share folder preferences through fresh-main restart without changing the saved pilot snapshot', async () => {
  const base = process.env.FITLAB_PICKER_FOLDER_EVIDENCE ?? 'output'
  mkdirSync(base, { recursive: true })
  const evidence = mkdtempSync(resolve(base, 'picker-folder-native-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_DEV_URL; delete env.FITLAB_MARKET_CONSENT
  env.FITLAB_GUI_DATA_ROOT = join(evidence, 'synthetic-profile')
  const library: CharacterStorage = {
    folders: [{ id: 'crew', name: 'Cargo Team', open: false }, { id: 'open-team', name: 'Open Team', open: true }],
    characters: [
      { id: 'alpha', name: 'Synthetic Alpha', folder: 'crew', profile: { defaultLevel: 0, levels: { 3300: 3 } } },
      { id: 'beta', name: 'Synthetic Beta', folder: 'open-team', profile: { defaultLevel: 5, levels: { 3300: 0 } } },
    ],
  }
  const records: TeardownRecord[] = [], actual: Record<string, unknown> = { fixedHost: lock, syntheticLibrary: library, records }
  const launch = () => _electron.launch({ args: [resolve('tests/fixtures/quiet-desktop.cjs')], env })
  const raw = (page: Page) => page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
  const pickerFolder = (page: Page, id: string) => page.locator(`[data-pilot-folder="${id}"]`)
  const characterFolder = (page: Page) => page.locator('.character-folder').filter({ hasText: 'Open Team' })
  const disk = () => readFileSync(join(env.FITLAB_GUI_DATA_ROOT!, 'newfitlab-gui/personal-fits.v1.json'), 'utf8')
  let savedBytes = '', savedRoster: string | null = null
  try {
    await runOwnedElectron(launch, async app => {
      const page = await app.firstWindow()
      await page.route('https://images.evetech.net/**', route => route.abort())
      await page.waitForURL(/\/dist\/desktop\.html(?:#.*)?$/, { waitUntil: 'domcontentloaded' })
      expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isVisible())).toBe(false)
      await page.evaluate(({ key, library }) => localStorage.setItem(key, JSON.stringify(library)), { key: CHARACTER_KEY, library })
      // Load only the synthetic roster into the continuously mounted Characters consumer.
      await page.reload()
      await createPersonalFit(page)
      await ui(page.locator('#engine-status')).toHaveText(t('zh-CN', 'fit.available'))
      await page.locator('#pilot').click()
      await ui(pickerFolder(page, 'crew')).toHaveJSProperty('open', false)
      await page.locator('#pilot-dialog input').fill('Synthetic Alpha')
      await ui(pickerFolder(page, 'crew')).toHaveJSProperty('open', true)
      expect(await raw(page)).toBe(JSON.stringify(library))
      await page.locator('[data-pilot-id="alpha"]').click()
      await ui.poll(() => app.evaluate(() => (globalThis as unknown as {
        pilotExchanges: { request: { skills: unknown } }[]
      }).pilotExchanges.at(-1)?.request.skills)).toEqual(library.characters[0]!.profile)
      await ui(page.locator('#engine-status')).toHaveText(t('zh-CN', 'fit.available'))
      await page.locator('#save-fit').click()
      await ui(page.locator('#save')).toHaveText(t('zh-CN', 'personal.saved'))
      savedBytes = disk()
      expect(JSON.parse(savedBytes).fits[0]).toMatchObject({ characterId: 'alpha', characterName: 'Synthetic Alpha',
        request: { skills: library.characters[0]!.profile } })
      const before = await app.evaluate(() => (globalThis as unknown as { pilotExchanges: unknown[] }).pilotExchanges)
      await page.locator('#pilot').click(); await page.locator('#pilot-dialog input').fill('')
      await ui(page.locator('[data-pilot-id="alpha"]')).toHaveAttribute('aria-pressed', 'true')
      await pickerFolder(page, 'open-team').locator('summary').click()
      await ui.poll(async () => JSON.parse((await raw(page))!).folders[1].open).toBe(false)
      await page.keyboard.press('Escape')
      await page.locator('a[href="#characters"]').first().click()
      await ui(characterFolder(page)).toHaveJSProperty('open', false)
      await characterFolder(page).locator('summary').click()
      await ui.poll(async () => JSON.parse((await raw(page))!).folders[1].open).toBe(true)
      await page.locator('a[href="#fitting"]').first().click(); await page.locator('#pilot').click()
      await ui(pickerFolder(page, 'open-team')).toHaveJSProperty('open', true)
      await pickerFolder(page, 'open-team').locator('summary').focus(); await page.keyboard.press('Enter')
      await ui.poll(async () => JSON.parse((await raw(page))!).folders[1].open).toBe(false)
      await page.keyboard.press('Escape')
      savedRoster = await raw(page)
      expect(JSON.parse(savedRoster!).characters).toEqual(library.characters)
      expect(disk()).toBe(savedBytes)
      await page.waitForTimeout(250)
      expect(await app.evaluate(() => (globalThis as unknown as { pilotExchanges: unknown[] }).pilotExchanges)).toEqual(before)
      actual.beforeRestart = { savedBytes, savedRoster, exchanges: before }
    }, { onRecord: record => records.push(record) })
    await runOwnedElectron(launch, async app => {
      const page = await app.firstWindow()
      await page.route('https://images.evetech.net/**', route => route.abort())
      await page.waitForURL(/\/dist\/desktop\.html(?:#.*)?$/, { waitUntil: 'domcontentloaded' })
      await ui(page.locator('#pilot')).toHaveAttribute('title', 'Synthetic Alpha')
      expect(await raw(page)).toBe(savedRoster); expect(disk()).toBe(savedBytes)
      await page.locator('#pilot').click()
      await ui(pickerFolder(page, 'crew')).toHaveJSProperty('open', false)
      await ui(pickerFolder(page, 'open-team')).toHaveJSProperty('open', false)
      await ui(page.locator('[data-pilot-id="alpha"]')).toHaveAttribute('aria-pressed', 'true')
      await page.keyboard.press('Escape')
      await page.locator('a[href="#characters"]').first().click()
      await ui(characterFolder(page)).toHaveJSProperty('open', false)
      expect(JSON.parse((await raw(page))!).characters).toEqual(library.characters)
      actual.webPreferences = await app.evaluate(({ BrowserWindow }) => {
        const contents = BrowserWindow.getAllWindows()[0]!.webContents as unknown as { getLastWebPreferences(): Record<string, unknown> }
        return contents.getLastWebPreferences()
      })
      expect(actual.webPreferences).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false })
      expect(await page.evaluate(() => typeof (globalThis as unknown as Record<string, unknown>).require)).toBe('undefined')
    }, { onRecord: record => records.push(record) })
    expect(records).toHaveLength(2); expect(records[0]!.pid).not.toBe(records[1]!.pid)
    for (const record of records) expect(record).toMatchObject({ forced: false, exitObserved: true, exitCode: 0, cleanupErrors: [] })
    actual.error = null
  } catch (error) { actual.error = error instanceof Error ? error.stack : String(error); throw error }
  finally {
    await cleanupActiveOwnedElectron()
    writeFileSync(join(evidence, 'actual.json'), JSON.stringify(actual, null, 2), { flag: 'wx' })
    console.info('Retained picker folder native originals:', evidence)
  }
}, 90000)
