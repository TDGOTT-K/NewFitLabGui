import { expect as browserExpect, type Page } from '@playwright/test'
import { fixtureElectron as _electron } from '../../../tests/helpers/fixture-electron'
import { afterEach, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { CHARACTER_KEY, type GuiCharacter } from './model'
import type { FitResult } from '../engine/types'
import { t } from '../i18n/keyed/messages'
import { cleanupActiveOwnedElectron, runOwnedElectron, type TeardownRecord } from '../../../tests/helpers/owned-electron'
import { createPersonalFit } from '../../../tests/helpers/create-personal-fit'
import { dispatchPasteSave, expectSavedPaste, pasteSaveFixture, pasteSaveLibrary,
  pasteSavePayload, pasteSaveRaw } from '../../../tests/helpers/character-paste-save'

afterEach(cleanupActiveOwnedElectron)
it('native acknowledged Paste survives fresh main restart independently from its source and saved fitting snapshot', async () => {
  const base = process.env.FITLAB_CHARACTER_PASTE_SAVE_EVIDENCE ?? 'output'
  mkdirSync(base, { recursive: true })
  const evidence = mkdtempSync(resolve(base, 'character-paste-save-native-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_DEV_URL; delete env.FITLAB_MARKET_CONSENT
  const dataRoot = join(evidence, 'synthetic-profile')
  env.FITLAB_GUI_DATA_ROOT = dataRoot
  const records: TeardownRecord[] = [], replies: unknown[] = []
  const launch = () => _electron.launch({ args: ['.'], env })
  let person: GuiCharacter, saved: unknown, expectedRaw: string | null = null, failure: unknown, preferences: unknown
  async function readback(page: Page, fittingVisible = true) {
    const result = await page.evaluate(() => window.fitlabPersonalFits!.list())
    expect(result.ok).toBe(true); if (!result.ok) throw new Error(result.code)
    expect(result.library.fits).toHaveLength(1)
    const fit = result.library.fits[0]!
    expect(fit).toMatchObject({ characterId: person.id, characterName: person.name, request: { skills: pasteSavePayload.profile } })
    const reply = await page.evaluate(request => window.fitlabEngine!.evaluateFit(request), fit.request)
    replies.push({ request: fit.request, reply })
    expect(reply.ok).toBe(true); if (!reply.ok) throw new Error(String(reply.error.code))
    if (fittingVisible) await browserExpect(page.locator('[data-stat="cpu.used"]')).toHaveAttribute('data-value', String((reply.result as FitResult).stats['cpu.used']))
    return result.library
  }
  try {
    await runOwnedElectron(launch, async app => {
      const page = await app.firstWindow(); await page.waitForURL(/\/dist\/desktop\.html(?:#.*)?$/)
      await page.route('https://images.evetech.net/**', route => route.abort())
      await page.evaluate(({ key, fixture }) => {
        localStorage.setItem('fitlab-language', 'zh-CN'); localStorage.setItem('fitlab.theme', 'dark')
        localStorage.setItem(key, JSON.stringify(fixture))
      }, { key: CHARACTER_KEY, fixture: pasteSaveFixture })
      await page.reload(); await page.locator('a[href="#characters"]').first().click()
      await page.locator('[data-id=source]').click()
      await dispatchPasteSave(page); person = await expectSavedPaste(page)
      expect((await pasteSaveLibrary(page)).characters).toEqual([pasteSaveFixture.characters[0], person])
      await page.locator('a[href="#library"]').first().click(); await createPersonalFit(page)
      await page.locator('#pilot').click(); await page.locator(`[data-pilot-id="${person.id}"]`).click()
      await page.locator('#save-fit').click(); await browserExpect(page.locator('#save')).toHaveText(t('zh-CN', 'personal.saved'))
      saved = await readback(page)
      await page.locator('a[href="#characters"]').first().click()
      await page.locator(`[data-id="${person.id}"]`).click({ button: 'right' })
      await page.getByRole('menuitem', { name: t('zh-CN', 'characters.edit'), exact: true }).click()
      await page.locator('#skill-search').fill('3300')
      await page.locator('[data-skill-type-id="3300"] .skill-level-box').nth(3).click()
      await page.locator('#character-save').click(); await browserExpect(page.locator('.character-edit-footer')).toHaveCount(0)
      expect((await pasteSaveLibrary(page)).characters).toEqual([pasteSaveFixture.characters[0],
        { ...person, profile: { defaultLevel: 0, levels: { 3300: 4, 3301: 0 } } }])
      expectedRaw = await pasteSaveRaw(page); expect(await readback(page, false)).toEqual(saved)
      await page.screenshot({ path: join(evidence, 'acknowledged-before-main-close.png') })
    }, { onRecord: record => records.push(record) })
    await runOwnedElectron(launch, async app => {
      const page = await app.firstWindow(); await page.waitForURL(/\/dist\/desktop\.html(?:#.*)?$/)
      expect(await pasteSaveRaw(page)).toBe(expectedRaw); expect(await readback(page)).toEqual(saved)
      await page.locator('a[href="#characters"]').first().click()
      await browserExpect(page.locator(`[data-id="${person.id}"]`)).toBeVisible()
      await browserExpect(page.locator('.character-edit-footer')).toHaveCount(0)
      expect((await pasteSaveLibrary(page)).characters[0]).toEqual(pasteSaveFixture.characters[0])
      preferences = await app.evaluate(({ BrowserWindow }) => {
        const contents = BrowserWindow.getAllWindows()[0]!.webContents as unknown as { getLastWebPreferences(): Record<string, unknown> }
        return contents.getLastWebPreferences()
      })
      expect(preferences).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false })
      expect(await page.evaluate(() => typeof (globalThis as any).require)).toBe('undefined')
      expect(JSON.parse(readFileSync(join(dataRoot, 'newfitlab-gui/personal-fits.v1.json'), 'utf8'))).toEqual(saved)
      await page.screenshot({ path: join(evidence, 'acknowledged-after-main-restart.png') })
    }, { onRecord: record => records.push(record) })
    expect(records).toHaveLength(2); expect(records[0]!.pid).not.toBe(records[1]!.pid)
    for (const record of records) expect(record).toMatchObject({ bodyFailed: false, forced: false, exitObserved: true, exitCode: 0, cleanupErrors: [] })
  } catch (error) { failure = error; throw error }
  finally {
    writeFileSync(join(evidence, 'actual.json'), JSON.stringify({ fixedHost: JSON.parse(readFileSync('tools/host-artifact-lock.json', 'utf8')),
      syntheticOnly: true, expectedRaw, saved, replies, preferences, records, error: failure instanceof Error ? failure.stack : null }, null, 2), { flag: 'wx' })
    console.log('Retained native acknowledged character-Paste originals:', evidence)
  }
})
