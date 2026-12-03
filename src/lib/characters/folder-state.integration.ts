import { expect as browserExpect, type Page } from '@playwright/test'
import { fixtureElectron as _electron } from '../../../tests/helpers/fixture-electron'
import { afterEach, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { CHARACTER_KEY, type CharacterStorage, type GuiCharacter } from './model'
import { t } from '../i18n/keyed/messages'
import type { FitResult } from '../engine/types'
import { cleanupActiveOwnedElectron, runOwnedElectron, type TeardownRecord } from '../../../tests/helpers/owned-electron'
import { createPersonalFit } from '../../../tests/helpers/create-personal-fit'

afterEach(cleanupActiveOwnedElectron)
it('native folder preferences survive fresh main restart without changing explicitly saved characters or fit snapshots', async () => {
  const base = process.env.FITLAB_CHARACTER_FOLDER_EVIDENCE ?? 'output'
  mkdirSync(base, { recursive: true })
  const evidence = mkdtempSync(resolve(base, 'character-folder-native-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_DEV_URL; delete env.FITLAB_MARKET_CONSENT
  const dataRoot = join(evidence, 'synthetic-profile')
  env.FITLAB_GUI_DATA_ROOT = dataRoot
  const records: TeardownRecord[] = [], replies: unknown[] = []
  const launch = () => _electron.launch({ args: ['.'], env })
  const raw = (page: Page) => page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
  const stored = async (page: Page) => JSON.parse((await raw(page))!) as CharacterStorage
  const folder = (page: Page) => page.locator('.character-folder').filter({ has: page.locator('summary span', { hasText: 'Fixture Folder' }) })
  const profile = { defaultLevel: 0, levels: { 3300: 3 } }
  let alpha: GuiCharacter, characters: GuiCharacter[], saved: unknown, characterRaw: string | null = null, failure: unknown, preferences: unknown
  async function action(page: Page, person: GuiCharacter, name: string) {
    await page.locator(`[data-id="${person.id}"]`).click({ button: 'right' })
    await page.getByRole('menuitem', { name, exact: true }).click()
  }
  async function namePrompt(page: Page, name: string) {
    const input = page.locator('.character-action-dialog[open]').getByRole('textbox')
    await browserExpect(input).toBeFocused()
    await page.keyboard.type(name); await page.keyboard.press('Enter')
  }
  async function readback(page: Page, fittingVisible = true) {
    const result = await page.evaluate(() => window.fitlabPersonalFits!.list())
    expect(result.ok).toBe(true); if (!result.ok) throw new Error(result.code)
    expect(result.library.fits).toHaveLength(1)
    const fit = result.library.fits[0]!
    expect(fit).toMatchObject({ characterId: alpha.id, characterName: alpha.name, request: { skills: profile } })
    const reply = await page.evaluate(request => window.fitlabEngine!.evaluateFit(request), fit.request)
    replies.push({ request: fit.request, reply })
    expect(reply.ok).toBe(true); if (!reply.ok) throw new Error(String(reply.error.code))
    if (fittingVisible) await browserExpect(page.locator('[data-stat="cpu.used"]')).toHaveAttribute('data-value', String((reply.result as FitResult).stats['cpu.used']))
    return result.library
  }
  try {
    await runOwnedElectron(launch, async app => {
      const page = await app.firstWindow()
      await page.waitForURL(/\/dist\/desktop\.html(?:#.*)?$/)
      await page.route('https://images.evetech.net/**', route => route.abort())
      await page.getByRole('link', { name: t('zh-CN', 'header.settings'), exact: true }).click()
      await page.locator('#settings-language').selectOption('en'); await page.keyboard.press('Escape')
      await page.locator('a[href="#characters"]').first().click()
      await browserExpect(page.locator('#character-detail > .source-note')).toHaveText(t('en', 'characters.manualNotice'))
      await page.locator('#character-add').click()
      await page.getByRole('menuitem', { name: t('en', 'characters.newCustom'), exact: true }).click()
      await namePrompt(page, 'Alpha')
      await page.locator('#skill-search').fill('Gunnery')
      await page.locator('[data-skill-type-id="3300"] .skill-level-box').nth(2).click()
      await page.locator('#character-save').click()
      await browserExpect(page.locator('#character-status')).toHaveText(t('en', 'characters.saved'))
      alpha = (await stored(page)).characters[0]!
      expect(alpha.profile).toEqual(profile)
      await action(page, alpha, t('en', 'characters.copyAction'))
      await namePrompt(page, 'Beta')
      await page.locator('#skill-search').fill('Gunnery')
      await page.locator('[data-skill-type-id="3300"] .skill-level-box').nth(3).click()
      await page.locator('#character-save').click()
      await browserExpect(page.locator('#character-status')).toHaveText(t('en', 'characters.saved'))
      expect((await stored(page)).characters.map(c => c.profile)).toEqual([profile, { defaultLevel: 0, levels: { 3300: 4 } }])
      await page.locator('#character-add').click()
      await page.getByRole('menuitem', { name: t('en', 'characters.newFolder'), exact: true }).click()
      await namePrompt(page, 'Fixture Folder')
      await action(page, alpha, t('en', 'characters.moveFolder', { name: 'Fixture Folder' }))
      characters = (await stored(page)).characters
      await folder(page).locator('summary').click()
      await browserExpect.poll(async () => (await stored(page)).folders[0]!.open).toBe(false)
      await page.locator('a[href="#library"]').first().click()
      await createPersonalFit(page)
      await page.locator('#pilot').click()
      const pickerFolder = page.locator(`[data-pilot-folder="${characters[0]!.folder}"]`)
      await browserExpect(pickerFolder).toHaveJSProperty('open', false)
      const preferred = await raw(page)
      await page.locator('#pilot-dialog input').fill(alpha.name)
      await browserExpect(pickerFolder).toHaveJSProperty('open', true)
      expect(await raw(page)).toBe(preferred)
      await page.locator(`[data-pilot-id="${alpha.id}"]`).click()
      await page.locator('#save-fit').click()
      await browserExpect(page.locator('#save')).toHaveText(t('en', 'personal.saved'))
      saved = await readback(page)
      await page.locator('a[href="#characters"]').first().click()
      await browserExpect(folder(page)).toHaveJSProperty('open', false)
      characterRaw = await raw(page)
      await page.locator('#character-search').fill('Alpha')
      await browserExpect(folder(page)).toHaveJSProperty('open', true)
      expect(await raw(page)).toBe(characterRaw)
      await page.locator('#character-search').fill('')
      await browserExpect(folder(page)).toHaveJSProperty('open', false)
      expect((await stored(page)).characters).toEqual(characters)
      expect(await readback(page, false)).toEqual(saved)
      await page.screenshot({ path: join(evidence, 'collapsed-before-main-close.png') })
    }, { onRecord: record => records.push(record) })
    await runOwnedElectron(launch, async app => {
      const page = await app.firstWindow(); await page.waitForURL(/\/dist\/desktop\.html(?:#.*)?$/)
      expect(await raw(page)).toBe(characterRaw)
      expect(await readback(page)).toEqual(saved)
      await page.locator('a[href="#characters"]').first().click()
      await browserExpect(folder(page)).toHaveJSProperty('open', false)
      expect((await stored(page)).characters).toEqual(characters)
      await page.screenshot({ path: join(evidence, 'collapsed-after-main-restart.png') })
      preferences = await app.evaluate(({ BrowserWindow }) => {
        const contents = BrowserWindow.getAllWindows()[0]!.webContents as unknown as { getLastWebPreferences(): Record<string, unknown> }
        return contents.getLastWebPreferences()
      })
      expect(preferences).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false })
      expect(await page.evaluate(() => typeof (globalThis as any).require)).toBe('undefined')
      expect(JSON.parse(readFileSync(join(dataRoot, 'newfitlab-gui/personal-fits.v1.json'), 'utf8'))).toEqual(saved)
    }, { onRecord: record => records.push(record) })
    expect(records).toHaveLength(2)
    expect(records[0]!.pid).not.toBe(records[1]!.pid)
    for (const record of records) expect(record).toMatchObject({ bodyFailed: false, forced: false, exitObserved: true, exitCode: 0, cleanupErrors: [] })
  } catch (error) { failure = error; throw error }
  finally {
    writeFileSync(join(evidence, 'actual.json'), JSON.stringify({ fixedHost: JSON.parse(readFileSync('tools/host-artifact-lock.json', 'utf8')),
      syntheticOnly: true, characterRaw, saved, replies, preferences, records, error: failure instanceof Error ? failure.stack : null }, null, 2), { flag: 'wx' })
    console.log('Retained native character-folder originals:', evidence)
  }
})
