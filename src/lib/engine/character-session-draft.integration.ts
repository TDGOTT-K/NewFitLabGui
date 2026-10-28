import { _electron, expect as ui } from '@playwright/test'
import { mkdtemp, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { CHARACTER_KEY } from '../characters/model'
import { exerciseCharacterSessionDraft, sessionDraftLibrary } from '../../../tests/helpers/character-session-draft'
import { cleanupActiveOwnedElectron, runOwnedElectron } from '../../../tests/helpers/owned-electron'

afterEach(cleanupActiveOwnedElectron)

// Document reload in one isolated native session, NOT full-shutdown persistence.
it('sandboxed production character session draft survives reload without changing saved ownership', async () => {
  const output = resolve('output'); await mkdir(output, { recursive: true })
  const directory = await mkdtemp(join(output, 'character-session-native-'))
  const excluded = new Set(['ELECTRON_RUN_AS_NODE', 'FITLAB_DEV_URL', 'FITLAB_MARKET_CONSENT'])
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] =>
    entry[1] !== undefined && !excluded.has(entry[0])))
  env.FITLAB_GUI_DATA_ROOT = join(directory, 'synthetic-profile')
  await runOwnedElectron(() => _electron.launch({ args: [resolve('tests/fixtures/quiet-desktop.cjs')], env }), async app => {
    const page = await app.firstWindow(), errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('https://images.evetech.net/**', route => route.abort())
    await page.waitForURL(/\/dist\/index\.html(?:#.*)?$/, { waitUntil: 'domcontentloaded' })
    expect(await app.evaluate(({ BrowserWindow }) => {
      const preferences = (BrowserWindow.getAllWindows()[0]!.webContents as unknown as {
        getLastWebPreferences(): { sandbox: boolean; contextIsolation: boolean; nodeIntegration: boolean }
      }).getLastWebPreferences()
      return { sandbox: preferences.sandbox, isolated: preferences.contextIsolation, node: preferences.nodeIntegration }
    })).toEqual({ sandbox: true, isolated: true, node: false })
    expect(await page.evaluate(() => ({ node: typeof (globalThis as Record<string, unknown>).require,
      process: typeof (globalThis as Record<string, unknown>).process }))).toEqual({ node: 'undefined', process: 'undefined' })
    // The real existing preload/Host supplies metadata. No synthetic Host reply
    // or successful numerical calculation is substituted by this native test.
    expect((await page.evaluate(() => window.fitlabEngine!.engineInfo())).ok).toBe(true)
    await page.evaluate(({ key, library }) => {
      localStorage.setItem(key, JSON.stringify(library)); localStorage.setItem('fitlab-language', 'en')
      location.hash = '#characters'
    }, { key: CHARACTER_KEY, library: sessionDraftLibrary })
    await page.reload()
    await ui(page.locator('#characters-page')).toBeVisible()
    await exerciseCharacterSessionDraft(page)
    expect(errors).toEqual([])
  })
  // No recursive fixture removal; only this test's small synthetic profile is retained.
  console.info('Character session native fixture:', directory)
}, 90000)
