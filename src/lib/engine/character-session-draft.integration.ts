import { expect as ui } from '@playwright/test'
import { fixtureElectron as _electron } from '../../../tests/helpers/fixture-electron'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { CHARACTER_KEY } from '../characters/model'
import { characterLibraryRaw, characterSessionRaw, exerciseCharacterSessionDraft, sessionDraftLibrary } from '../../../tests/helpers/character-session-draft'
import { cleanupActiveOwnedElectron, runOwnedElectron, type TeardownRecord } from '../../../tests/helpers/owned-electron'

type ReloadConsent = { handler(event: { preventDefault(): void }): void; accepted: boolean }

afterEach(cleanupActiveOwnedElectron)

// Document reload in one isolated native session, NOT full-shutdown persistence.
it('sandboxed production character session draft survives reload without changing saved ownership', async () => {
  const output = resolve('output'); await mkdir(output, { recursive: true })
  const directory = await mkdtemp(join(output, 'character-session-native-'))
  const excluded = new Set(['ELECTRON_RUN_AS_NODE', 'FITLAB_DEV_URL', 'FITLAB_MARKET_CONSENT'])
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] =>
    entry[1] !== undefined && !excluded.has(entry[0])))
  env.FITLAB_GUI_DATA_ROOT = join(directory, 'synthetic-profile')
  const records: TeardownRecord[] = [], reloadConsents: boolean[] = [], dialogs: string[] = [], replies: unknown[] = []
  let failure: unknown, libraryRaw: string | null = null, sessionRaw: string | null = null
  try {
    await runOwnedElectron(() => _electron.launch({ args: ['.'], env }), async app => {
      const page = await app.firstWindow(), errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      // Electron supplies the native veto, not Chromium's JS-dialog accept API.
      // Claim notifications so Playwright does not auto-dismiss a nonexistent JS dialog.
      page.on('dialog', prompt => dialogs.push(prompt.type()))
      await page.route('https://images.evetech.net/**', route => route.abort())
      await page.waitForURL(/\/dist\/desktop\.html(?:#.*)?$/, { waitUntil: 'domcontentloaded' })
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
      const info = await page.evaluate(() => window.fitlabEngine!.engineInfo())
      replies.push(info); expect(info.ok).toBe(true)
      await page.evaluate(({ key, library }) => {
        localStorage.setItem(key, JSON.stringify(library)); localStorage.setItem('fitlab-language', 'en')
        location.hash = '#characters'
      }, { key: CHARACTER_KEY, library: sessionDraftLibrary })
      await page.reload()
      await ui(page.locator('#characters-page')).toBeVisible()
      await exerciseCharacterSessionDraft(page, async document => {
        // Explicit test-user consent applies to this reload only. Observe the real
        // will-prevent-unload veto, then grant leaving through Electron's own API.
        // Never disable Characters' guard or authorize a window close or Save.
        await app.evaluate(({ BrowserWindow }) => {
          const contents = BrowserWindow.getAllWindows()[0]!.webContents
          const slot: ReloadConsent = { accepted: false, handler(event) { slot.accepted = true; event.preventDefault() } }
          ;(globalThis as unknown as { characterReloadConsent: ReloadConsent }).characterReloadConsent = slot
          contents.on('will-prevent-unload', slot.handler)
        })
        try { await document.reload() }
        finally {
          reloadConsents.push(await app.evaluate(({ BrowserWindow }) => {
            const slot = (globalThis as unknown as { characterReloadConsent: ReloadConsent }).characterReloadConsent
            BrowserWindow.getAllWindows()[0]!.webContents.removeListener('will-prevent-unload', slot.handler)
            return slot.accepted
          }))
        }
        await ui(document.locator('#characters-page')).toBeVisible()
      })
      expect(reloadConsents).toEqual([true, false, true, false])
      expect(dialogs.every(type => type === 'beforeunload')).toBe(true)
      libraryRaw = await characterLibraryRaw(page); sessionRaw = await characterSessionRaw(page)
      await page.screenshot({ path: join(directory, 'after-document-restoration-save-and-discard.png') })
      expect(errors).toEqual([])
    }, { onRecord: record => records.push(record) })
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({ bodyFailed: false, forced: false, exitObserved: true, exitCode: 0, cleanupErrors: [] })
  } catch (error) { failure = error; throw error }
  finally {
    await writeFile(join(directory, 'actual.json'), JSON.stringify({ documentReloadOnly: true, syntheticOnly: true,
      reloadConsents, dialogs, replies, libraryRaw, sessionRaw, records, error: failure instanceof Error ? failure.stack : null }, null, 2), { flag: 'wx' })
  }
  // No recursive fixture removal; only this test's small synthetic profile is retained.
  console.info('Character session native fixture:', directory)
}, 90000)
