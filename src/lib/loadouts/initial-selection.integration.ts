import { expect as ui } from '@playwright/test'
import { fixtureElectron as _electron } from '../../../tests/helpers/fixture-electron'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { cleanupActiveOwnedElectron, runOwnedElectron, type TeardownRecord } from '../../../tests/helpers/owned-electron'
import { LOADOUT_KEY, type LoadoutLibrary } from './model'
import { t } from '../i18n/keyed/messages'
import lock from '../../../tools/host-artifact-lock.json'

afterEach(cleanupActiveOwnedElectron)

// Real production main/preload/Host; plans are synthetic local input, not
// installed/admitted effects. Quiet Electron is not visible/focus acceptance.
it('native initial saved-plan selection is clean and independent, without Save, Apply or a fit evaluation', async () => {
  const output = resolve('output'); await mkdir(output, { recursive: true })
  const directory = await mkdtemp(join(output, 'initial-plan-native-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_DEV_URL; delete env.FITLAB_MARKET_CONSENT
  env.FITLAB_GUI_DATA_ROOT = join(directory, 'synthetic-profile')
  const records: TeardownRecord[] = [], actual: Record<string, unknown> = { directory, lock, records, quiet: true }
  const library: LoadoutLibrary = { version: 1, revision: 7, plans: [
    { id: 'alpha', name: 'Alpha', items: [{ typeId: 19540, kind: 'implant', slot: 1 }] },
    { id: 'beta', name: 'Beta', items: [] },
  ] }
  try {
    await runOwnedElectron(() => _electron.launch({ args: [resolve('tests/fixtures/quiet-desktop.cjs')], env }), async app => {
      const page = await app.firstWindow(), errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.route('https://images.evetech.net/**', route => route.abort())
      await page.waitForURL(/\/dist\/desktop\.html(?:#.*)?$/, { waitUntil: 'domcontentloaded' })
      const exchanges = () => app.evaluate(() => (globalThis as unknown as { pilotExchanges: unknown[] }).pilotExchanges)
      await ui.poll(async () => (await exchanges()).length).toBeGreaterThan(0)
      await page.evaluate(({ key, library }) => localStorage.setItem(key, JSON.stringify(library)), { key: LOADOUT_KEY, library })
      await page.addInitScript(key => {
        const set = Storage.prototype.setItem
        ;(window as unknown as { initialPlanWrites: string[] }).initialPlanWrites = []
        Storage.prototype.setItem = function (name, value) {
          if (name === key) (window as unknown as { initialPlanWrites: string[] }).initialPlanWrites.push(value)
          return set.call(this, name, value)
        }
      }, LOADOUT_KEY)
      // The real document replacement resets session editors and reads the
      // synthetic GUI library; no old state or system clipboard is imported.
      const prior = (await exchanges()).length
      await page.reload()
      await ui.poll(async () => (await exchanges()).length).toBeGreaterThan(prior)
      const before = await exchanges(), raw = await page.evaluate(key => localStorage.getItem(key), LOADOUT_KEY)
      await page.locator('.library-row').first().click()
      await ui(page.locator('#engine-status')).toHaveText(t('zh-CN', 'fit.available'))
      await page.locator('#implant-config').click()
      await page.locator('#plan-picker .loadout-manage').click()
      const plans = page.locator('.loadout-dialog'), editor = plans.locator('.plan-editor')
      await ui(plans.locator('.plan-list button[aria-pressed="true"] .plan-entry-name')).toHaveText('Alpha')
      const name = editor.locator('.plan-name-row h2')
      const nameInput = editor.getByRole('textbox', { name: t('zh-CN', 'loadouts.name'), exact: true })
      await ui(name).toHaveText('Alpha')
      await ui(nameInput).toHaveCount(0)
      await ui(editor.locator('[data-installed-type="19540"]')).toHaveCount(1)
      await ui(editor.getByText(t('zh-CN', 'loadouts.draft'), { exact: true })).toHaveCount(0)
      await ui(editor.getByRole('button', { name: t('zh-CN', 'loadouts.moreActions'), exact: true })).toBeEnabled()
      await ui(page.locator('#undo')).toBeDisabled()
      await ui(page.locator('#redo')).toBeDisabled()
      expect(await exchanges()).toEqual(before)
      expect(await page.evaluate(key => localStorage.getItem(key), LOADOUT_KEY)).toBe(raw)
      expect(await page.evaluate(() => (window as unknown as { initialPlanWrites: string[] }).initialPlanWrites)).toEqual([])
      await editor.getByRole('button', { name: t('zh-CN', 'loadouts.editName'), exact: true }).click()
      await ui(nameInput).toHaveValue('Alpha')
      await nameInput.fill('  Independent unsaved draft  ')
      await nameInput.press('Enter')
      await ui(name).toHaveText('Independent unsaved draft')
      await ui(editor.getByText(t('zh-CN', 'loadouts.draft'), { exact: true })).toBeVisible()
      await ui(page.locator('#plans-panel .connected-plans .plan-name-row h2')).toHaveText('Alpha')
      expect(await page.evaluate(key => localStorage.getItem(key), LOADOUT_KEY)).toBe(raw)
      expect(await exchanges()).toEqual(before)
      expect(errors).toEqual([])
      actual.before = before; actual.after = await exchanges(); actual.originalLibrary = raw; actual.errors = errors
      // Explicit native consent retires only the unsaved editor before normal
      // exit; no library record/file is removed and no automatic Save occurs.
      await plans.getByRole('button', { name: t('zh-CN', 'workbenchTitle.close'), exact: true }).click()
      await ui(plans).not.toBeVisible()
      await page.locator('.window-close').click()
      await ui(page.locator('#loadout-quit-dialog')).toBeVisible()
      const closed = app.waitForEvent('close')
      await page.locator('[data-loadout-quit-choice="discard"]').click()
      await closed
    }, { onRecord: record => records.push(record) })
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({ forced: false, exitObserved: true, exitCode: 0, cleanupErrors: [] })
    actual.error = null
  } catch (error) { actual.error = String(error); throw error }
  finally {
    await cleanupActiveOwnedElectron()
    await writeFile(join(directory, 'actual.json'), JSON.stringify(actual, null, 2), { flag: 'wx' })
    console.info('Retained native initial-plan selection evidence:', directory)
  }
}, 60000)
