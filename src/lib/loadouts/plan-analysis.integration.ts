import { _electron, expect as ui } from '@playwright/test'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { cleanupActiveOwnedElectron, runOwnedElectron, type TeardownRecord } from '../../../tests/helpers/owned-electron'
import { CHARACTER_KEY } from '../characters/model'
import type { PlanAnalysis, PlanAnalysisRequest } from '../engine/plan-analysis'
import { t } from '../i18n/keyed/messages'
import { LOADOUT_KEY, type LoadoutLibrary } from './model'
import lock from '../../../tools/host-artifact-lock.json'

afterEach(cleanupActiveOwnedElectron)

it('runs real whole-draft analysis through both plan editors and preserves the saved input', async () => {
  const output = resolve('output')
  await mkdir(output, { recursive: true })
  const directory = await mkdtemp(join(output, 'plan-analysis-native-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_DEV_URL; delete env.FITLAB_MARKET_CONSENT
  env.FITLAB_GUI_DATA_ROOT = join(directory, 'synthetic-profile')
  const records: TeardownRecord[] = []
  const evidence: Record<string, unknown> = { lock, records, quiet: true }
  const profile = { defaultLevel: 0, levels: { 3300: 0, 3405: 1, 3411: 2 } }
  const items = [{ kind: 'implant', slot: 1, typeId: 2082 }, { kind: 'booster', slot: 1, typeId: 9950 }] as const
  const pilot = { name: 'Public calculation profile', profile }
  const library: LoadoutLibrary = { version: 1, revision: 1, plans: [
    { id: 'complete', name: 'Complete public plan', items: [...items] },
    { id: 'partial', name: 'Partial public plan', items: [{ ...items[0], slot: 2 }, items[1]], pilot },
  ] }
  try {
    await runOwnedElectron(() => _electron.launch({ args: [resolve('tests/fixtures/quiet-desktop.cjs')], env }), async app => {
      const page = await app.firstWindow()
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.route('https://images.evetech.net/**', route => route.abort())
      await page.waitForURL(/\/dist\/index\.html(?:#.*)?$/, { waitUntil: 'domcontentloaded' })
      const exchanges = () => app.evaluate(() => (globalThis as unknown as {
        planAnalysisExchanges: { request: PlanAnalysisRequest; response: PlanAnalysis }[]
      }).planAnalysisExchanges)
      const fitCount = () => app.evaluate(() => (globalThis as unknown as { pilotExchanges: unknown[] }).pilotExchanges.length)
      await ui.poll(fitCount).toBeGreaterThan(0)
      const raw = JSON.stringify(library)
      await page.evaluate(({ loadouts, characters, raw, pilot }) => {
        localStorage.setItem('fitlab-language', 'en')
        localStorage.setItem(loadouts, raw)
        localStorage.setItem(characters, JSON.stringify({ folders: [], characters: [{ id: 'public-pilot', folder: '', ...pilot }] }))
      }, { loadouts: LOADOUT_KEY, characters: CHARACTER_KEY, raw, pilot })
      await page.reload()
      await page.locator('.library-row').first().click()
      await ui(page.locator('#engine-status')).toHaveText(t('en', 'fit.available'))
      await page.locator('#implant-config').click()
      await page.locator('#plan-picker .loadout-manage').click()
      const dialog = page.locator('.loadout-dialog')
      const analysis = dialog.locator('.plan-analysis')
      const status = analysis.getByRole('status')
      const selector = dialog.getByRole('combobox', { name: t('en', 'loadouts.calculationPilot') })
      await ui(status).toHaveText(t('en', 'loadouts.analysisNeedsPilot'))
      expect(await exchanges()).toEqual([])
      const fittingBefore = await fitCount()

      await selector.selectOption('roster:public-pilot')
      await ui(status).toHaveText(t('en', 'loadouts.analysisPrerequisitesMet'))
      await ui(analysis).toContainText(t('en', 'loadouts.analysisPilotScope', { version: lock.engineVersion, name: pilot.name }))
      expect((await exchanges()).at(-1)).toMatchObject({
        request: { schemaVersion: 'pilot-plan-v1', items, pilotMode: 'profile', profile },
        response: { prerequisiteStatus: 'satisfied', coverage: { status: 'complete', evaluatedSlots: 2 }, selected: null },
      })
      await selector.selectOption('untrained')
      await ui(status).toHaveText(t('en', 'loadouts.analysisPrerequisitesUnmet'))
      await ui(analysis).toContainText(t('en', 'loadouts.analysisUntrainedScope', { version: lock.engineVersion }))
      expect((await exchanges()).at(-1)).toMatchObject({
        request: { items, pilotMode: 'untrained', profile: { defaultLevel: 0, levels: {} } },
        response: { prerequisiteStatus: 'unsatisfied', coverage: { status: 'complete' }, selected: null },
      })
      expect(await fitCount()).toBe(fittingBefore)
      const pngs = resolve('test-results', 'host-catalog-localization')
      await mkdir(pngs, { recursive: true })
      await page.screenshot({ path: join(pngs, 'plan-analysis-untrained.png') })
      await dialog.getByRole('button', { name: t('en', 'workbenchTitle.close'), exact: true }).click()
      await ui(dialog).not.toBeVisible()

      await page.evaluate(() => { location.hash = '#characters' })
      await page.locator('#plans-tab').click()
      const panel = page.locator('#plans-panel')
      await panel.locator('.plan-list button').filter({ hasText: 'Partial public plan' }).click()
      const partial = panel.locator('.plan-analysis')
      await ui(partial.getByRole('status')).toHaveText(t('en', 'loadouts.analysisPartial', { requested: 2, evaluated: 1 }))
      await ui(partial).toContainText('PLAN_SLOT_MISMATCH')
      await ui(partial).toContainText(t('en', 'loadouts.analysisSimulation'))
      expect((await exchanges()).at(-1)).toMatchObject({
        request: { items: library.plans[1]!.items, pilotMode: 'profile', profile },
        response: { coverage: { status: 'partial', requestedSlots: 2, evaluatedSlots: 1 }, selected: null },
      })
      expect(await page.evaluate(key => localStorage.getItem(key), LOADOUT_KEY)).toBe(raw)
      expect(errors).toEqual([])
      evidence.exchanges = await exchanges()
      await page.screenshot({ path: join(pngs, 'plan-analysis-partial.png') })

      // Retire only the fitting editor's unsaved selector change through the
      // existing native quit consent. Both original saved rows stay intact.
      await page.locator('.window-close').click()
      await ui(page.locator('#loadout-quit-dialog')).toBeVisible()
      const closed = app.waitForEvent('close')
      await page.locator('[data-loadout-quit-choice="discard"]').click()
      await closed
    }, { onRecord: record => records.push(record) })
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({ forced: false, exitObserved: true, exitCode: 0, cleanupErrors: [] })
  } catch (error) { evidence.error = String(error); throw error }
  finally {
    await cleanupActiveOwnedElectron()
    await writeFile(join(directory, 'actual.json'), JSON.stringify(evidence, null, 2), { flag: 'wx' })
    console.info('Retained native whole-draft analysis evidence:', directory)
  }
}, 60000)
