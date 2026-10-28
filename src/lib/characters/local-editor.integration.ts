import { _electron, expect as browserExpect, type Page } from '@playwright/test'
import { afterEach, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { CHARACTER_KEY } from './model'
import skillOrder from './skill-order.fixture.json'
import { t } from '../i18n/keyed/messages'
import { cleanupActiveOwnedElectron, runOwnedElectron, type TeardownRecord } from '../../../tests/helpers/owned-electron'
import { createPersonalFit } from '../../../tests/helpers/create-personal-fit'

afterEach(cleanupActiveOwnedElectron)
it('real native local skill editing preserves exact comparison snapshots through undo and main restart', async () => {
  mkdirSync('output', { recursive: true })
  const evidence = mkdtempSync(resolve('output/local-skills-native-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_DEV_URL; delete env.FITLAB_MARKET_CONSENT
  const dataRoot = join(evidence, 'synthetic-profile')
  env.FITLAB_GUI_DATA_ROOT = dataRoot
  const records: TeardownRecord[] = [], replies: unknown[] = []
  let saved: any, person: any, characterRaw: string | null = null, failure: unknown
  const launch = () => _electron.launch({ args: ['.'], env })
  async function readback(page: Page) {
    const library = await page.evaluate(() => window.fitlabPersonalFits!.list())
    expect(library.ok).toBe(true); if (!library.ok) throw new Error(library.code)
    expect(library.library.fits).toHaveLength(1)
    const request = library.library.fits[0]!.request
    expect(request.skills).toEqual({ defaultLevel: 0, levels: { 3300: 3 } })
    const result = await page.evaluate(request => window.fitlabEngine!.evaluateFit(request), request)
    replies.push({ request, reply: result })
    expect(result.ok).toBe(true); if (!result.ok) throw new Error(String(result.error.code))
    // Pinned Host actual output, not a UI formula or SP projection.
    expect((result.result as any).items['high:0']['51']).toBe(3525)
    await browserExpect(page.locator('[data-stat="cpu.used"]')).toHaveAttribute('data-value', String((result.result as any).stats['cpu.used']))
    return library.library
  }
  try {
    await runOwnedElectron(launch, async app => {
      const page = await app.firstWindow()
      await page.waitForURL(/\/dist\/index\.html(?:#.*)?$/)
      await page.route('https://images.evetech.net/**', route => route.abort())
      await page.getByRole('link', { name: t('zh-CN', 'header.settings'), exact: true }).click()
      await page.locator('#settings-language').selectOption('en'); await page.keyboard.press('Escape')
      await page.locator('a[href="#characters"]').first().click()
      await browserExpect(page.locator('#character-skills .source-note')).toHaveCount(0)
      await browserExpect(page.locator('#character-detail > .source-note')).toHaveText(t('en', 'characters.manualNotice'))
      // Real reviewed Host, not the metadata replay used by browser tests. Sorting
      // stays Chinese-canonical even while labels are displayed in English.
      await page.locator('#skills-learned').uncheck()
      await browserExpect(page.locator('[data-skill-type-id]')).toHaveCount(511)
      expect(await page.locator('[data-skill-group="255"] [data-skill-type-id]').evaluateAll(rows =>
        rows.map(row => Number(row.getAttribute('data-skill-type-id'))))).toEqual(skillOrder.gunneryOrder)
      await page.locator('#skills-learned').check()
      await page.locator('#character-add').click()
      await page.getByRole('menuitem', { name: t('en', 'characters.newCustom'), exact: true }).click()
      await page.getByRole('textbox', { name: t('en', 'characters.name'), exact: true }).fill('Synthetic local level3')
      await page.getByRole('button', { name: t('en', 'characters.create'), exact: true }).click()
      await page.locator('#skill-search').fill('Gunnery')
      await page.locator('[data-skill-type-id="3300"] .skill-level-box').nth(2).click()
      await browserExpect(page.locator('#character-status')).toHaveText(t('en', 'characters.manualNotice'))
      await browserExpect(page.locator('#character-skill-points strong')).toHaveText('—')
      await page.locator('#character-save').click()
      await browserExpect(page.locator('#character-status')).toHaveText(t('en', 'characters.saved'))
      characterRaw = await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
      person = JSON.parse(characterRaw!).characters[0]
      expect(person.profile).toEqual({ defaultLevel: 0, levels: { 3300: 3 } })
      await page.locator('a[href="#library"]').first().click()
      await createPersonalFit(page)
      await page.locator('#pilot').click(); await page.locator(`[data-pilot-id="${person.id}"]`).click()
      await browserExpect(page.locator('#pilot')).toHaveAttribute('title', person.name)
      await page.locator('#undo').click(); await browserExpect(page.locator('#pilot')).not.toHaveAttribute('title', person.name)
      await page.locator('#redo').click(); await browserExpect(page.locator('#pilot')).toHaveAttribute('title', person.name)
      await page.locator('#search').fill('200mm AutoCannon II')
      await page.locator('#tree [data-id="2889"]').dblclick()
      await browserExpect(page.locator('[data-fitted-type-id="2889"]')).toBeVisible()
      await page.locator('#save-fit').click()
      await browserExpect(page.locator('#save')).toHaveText(t('en', 'personal.saved'))
      saved = await readback(page)
      expect(saved.fits[0]).toMatchObject({ characterId: person.id, characterName: person.name })
    }, { onRecord: record => records.push(record) })
    await runOwnedElectron(launch, async app => {
      const page = await app.firstWindow(); await page.waitForURL(/\/dist\/index\.html(?:#.*)?$/)
      await browserExpect(page.locator('#pilot')).toHaveAttribute('title', person.name)
      expect(await readback(page)).toEqual(saved)
      expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBe(characterRaw)
      await browserExpect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isFocused())).toBe(true)
      const prefs = await app.evaluate(({ BrowserWindow }) => {
        // Electron exposes this runtime introspection method but omits it from its public TS declaration.
        const contents = BrowserWindow.getAllWindows()[0]!.webContents as unknown as { getLastWebPreferences(): Record<string, unknown> }
        return contents.getLastWebPreferences()
      })
      expect(prefs).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false })
      expect(await page.evaluate(() => typeof (globalThis as any).require)).toBe('undefined')
      expect(JSON.parse(readFileSync(join(dataRoot, 'newfitlab-gui/personal-fits.v1.json'), 'utf8'))).toEqual(saved)
    }, { onRecord: record => records.push(record) })
    expect(records).toHaveLength(2)
    expect(records[0]!.pid).not.toBe(records[1]!.pid)
    for (const record of records) expect(record).toMatchObject({ bodyFailed: false, forced: false, exitObserved: true, exitCode: 0, cleanupErrors: [] })
  } catch (error) { failure = error; throw error }
  finally {
    writeFileSync(join(evidence, 'actual.json'), JSON.stringify({ fixedHost: JSON.parse(readFileSync('tools/host-artifact-lock.json', 'utf8')),
      syntheticOnly: true, characterRaw, saved, replies, records, error: failure instanceof Error ? failure.stack : null }, null, 2), { flag: 'wx' })
    console.log('Retained native local-skill originals:', evidence)
  }
})
