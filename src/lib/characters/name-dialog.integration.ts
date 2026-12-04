import { expect as browserExpect, type Page } from '@playwright/test'
import { fixtureElectron as _electron } from '../../../tests/helpers/fixture-electron'
import { afterEach, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { CHARACTER_KEY, COPY_SUFFIX, type CharacterStorage, type GuiCharacter } from './model'
import { t } from '../i18n/keyed/messages'
import type { FitResult } from '../engine/types'
import { cleanupActiveOwnedElectron, runOwnedElectron, type TeardownRecord } from '../../../tests/helpers/owned-electron'
import { createPersonalFit } from '../../../tests/helpers/create-personal-fit'

afterEach(cleanupActiveOwnedElectron)
it('native character name prompts accept direct typing; explicit saves and fresh main restart preserve independent fit snapshots', async () => {
  const base = process.env.FITLAB_CHARACTER_DIALOG_EVIDENCE ?? 'output'
  mkdirSync(base, { recursive: true })
  const evidence = mkdtempSync(resolve(base, 'character-name-native-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_DEV_URL; delete env.FITLAB_MARKET_CONSENT
  const dataRoot = join(evidence, 'synthetic-profile')
  env.FITLAB_GUI_DATA_ROOT = dataRoot
  const records: TeardownRecord[] = [], replies: unknown[] = [], promptMessages: string[] = []
  const launch = () => _electron.launch({ args: ['.'], env })
  const prompt = (page: Page) => page.locator('.character-action-dialog[open]')
  const stored = (page: Page) => page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
  const profile = { defaultLevel: 0, levels: { 3300: 3 } }
  let copied: GuiCharacter, saved: unknown, characterRaw: string | null = null, failure: unknown, preferences: unknown
  async function typeName(page: Page, initial: string, replacement: string) {
    const input = prompt(page).getByRole('textbox')
    await browserExpect(input).toBeFocused()
    await browserExpect(input).toHaveValue(initial)
    expect(await input.evaluate((node: HTMLInputElement) => [node.selectionStart, node.selectionEnd])).toEqual([0, initial.length])
    await page.keyboard.type(replacement)
  }
  async function message(page: Page, expected: string) {
    const text = prompt(page).locator('.flow-body > p')
    await browserExpect(text).toHaveText(expected)
    promptMessages.push((await text.textContent())!)
  }
  async function action(page: Page, person: GuiCharacter, key: 'characters.copyAction' | 'characters.rename') {
    await page.locator(`[data-id="${person.id}"]`).click({ button: 'right' })
    await page.getByRole('menuitem', { name: t('en', key), exact: true }).click()
  }
  async function readback(page: Page, fittingVisible = true) {
    const library = await page.evaluate(() => window.fitlabPersonalFits!.list())
    expect(library.ok).toBe(true); if (!library.ok) throw new Error(library.code)
    expect(library.library.fits).toHaveLength(1)
    const fit = library.library.fits[0]!
    expect(fit.request.skills).toEqual(profile)
    expect(fit).toMatchObject({ characterId: copied.id, characterName: 'Copied Pilot' })
    const reply = await page.evaluate(request => window.fitlabEngine!.evaluateFit(request), fit.request)
    replies.push({ request: fit.request, reply })
    expect(reply.ok).toBe(true); if (!reply.ok) throw new Error(String(reply.error.code))
    if (fittingVisible) await browserExpect(page.locator('[data-stat="cpu.used"]')).toHaveAttribute('data-value', String((reply.result as FitResult).stats['cpu.used']))
    return library.library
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
      await message(page, 'Character name')
      await typeName(page, '', 'Fixture Pilot')
      await page.keyboard.press('Enter')
      expect(await stored(page)).toBeNull()
      await page.locator('#skill-search').fill('Gunnery')
      await page.locator('[data-skill-type-id="3300"] .skill-level-box').nth(2).click()
      await page.locator('#character-save').click()
      await browserExpect(page.locator('#character-status')).toHaveText(t('en', 'characters.saved'))
      const originalRaw = await stored(page)
      const original: GuiCharacter = JSON.parse(originalRaw!).characters[0]
      expect(original.profile).toEqual(profile)
      await action(page, original, 'characters.copyAction')
      await message(page, 'Copy name')
      await typeName(page, original.name + COPY_SUFFIX, 'Copied Pilot')
      await page.screenshot({ path: join(evidence, 'copy-direct-typing.png') })
      await page.keyboard.press('Enter')
      await browserExpect(page.locator('.character-edit-footer')).toContainText('Copied Pilot')
      expect(await stored(page)).toBe(originalRaw)
      await page.locator('#character-save').click()
      await browserExpect(page.locator('#character-status')).toHaveText(t('en', 'characters.saved'))
      copied = (JSON.parse((await stored(page))!) as CharacterStorage).characters.find(c => c.id !== original.id)!
      expect(copied).toMatchObject({ name: 'Copied Pilot', profile })
      await page.locator('a[href="#library"]').first().click()
      await createPersonalFit(page)
      await page.locator('#pilot').click(); await page.locator(`[data-pilot-id="${copied.id}"]`).click()
      await page.locator('#save-fit').click()
      await browserExpect(page.locator('#save')).toHaveText(t('en', 'personal.saved'))
      saved = await readback(page)
      await page.locator('a[href="#characters"]').first().click()
      const beforeRename = await stored(page)
      await action(page, copied, 'characters.rename')
      await message(page, 'Character name')
      await typeName(page, copied.name, 'Cancelled Pilot')
      await page.keyboard.press('Escape')
      await browserExpect(prompt(page)).toHaveCount(0)
      expect(await stored(page)).toBe(beforeRename)
      await action(page, copied, 'characters.rename')
      await typeName(page, copied.name, 'Renamed Pilot')
      await page.keyboard.press('Enter')
      await browserExpect(page.locator(`[data-id="${copied.id}"]`)).toContainText('Renamed Pilot')
      characterRaw = await stored(page)
      expect(JSON.parse(characterRaw!)).toEqual({ characters: [original, { ...copied, name: 'Renamed Pilot' }], folders: [] })
      // Character rename must leave the already saved fit snapshot alone;
      // reopening a library row would be a separate replacement interaction.
      expect(await readback(page, false)).toEqual(saved)
      await browserExpect(page.locator('.character-edit-footer')).toHaveCount(0)
      await browserExpect(page.locator('#character-status')).toHaveText(t('en', 'characters.renamed'))
      await page.screenshot({ path: join(evidence, 'rename-before-main-close.png') })
    }, { onRecord: record => records.push(record) })
    await runOwnedElectron(launch, async app => {
      const page = await app.firstWindow(); await page.waitForURL(/\/dist\/desktop\.html(?:#.*)?$/)
      expect(await stored(page)).toBe(characterRaw)
      expect(await readback(page)).toEqual(saved)
      await page.locator('a[href="#characters"]').first().click()
      await browserExpect(page.locator(`[data-id="${copied.id}"]`)).toContainText('Renamed Pilot')
      await page.screenshot({ path: join(evidence, 'renamed-after-main-restart.png') })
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
      syntheticOnly: true, promptMessages, characterRaw, saved, replies, preferences, records, error: failure instanceof Error ? failure.stack : null }, null, 2), { flag: 'wx' })
    console.log('Retained native character-name originals:', evidence)
  }
})
