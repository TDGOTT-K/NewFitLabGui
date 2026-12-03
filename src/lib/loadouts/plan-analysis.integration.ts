import { expect as ui } from '@playwright/test'
import { fixtureElectron as _electron } from '../../../tests/helpers/fixture-electron'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { cleanupActiveOwnedElectron, runOwnedElectron, type TeardownRecord } from '../../../tests/helpers/owned-electron'
import { CHARACTER_KEY, NO_SKILLS_NAME } from '../characters/model'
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
  env.FITLAB_TEST_OFFSCREEN_CAPTURE = '1'
  const records: TeardownRecord[] = []
  const evidence: Record<string, unknown> = { lock, records, quiet: true }
  const profile = { defaultLevel: 0, levels: { 3300: 0, 3405: 1, 3411: 2 } }
  const items = [{ kind: 'implant', slot: 1, typeId: 2082 }, { kind: 'booster', slot: 1, typeId: 9950 }] as const
  const pilot = { name: 'Public calculation profile', profile }
  const library: LoadoutLibrary = { version: 1, revision: 1, plans: [
    { id: 'complete', name: 'Complete public plan', items: [...items] },
    { id: 'partial', name: 'Partial public plan', items: [{ ...items[0], slot: 2 }, items[1]], pilot },
    { id: 'empty', name: 'Empty public plan', items: [], pilot: {
      name: NO_SKILLS_NAME, profile: { defaultLevel: 0, levels: {} }, untrained: true,
    } },
  ] }
  try {
    await runOwnedElectron(() => _electron.launch({ args: [resolve('tests/fixtures/quiet-desktop.cjs')], env }), async app => {
      const page = await app.firstWindow()
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.stack ?? error.message))
      await page.route('https://images.evetech.net/**', route => route.abort())
      await page.waitForURL(/\/dist\/desktop\.html(?:#.*)?$/, { waitUntil: 'domcontentloaded' })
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
      const effects = dialog.locator('.plan-side-effects')
      const shield = effects.getByRole('button', { name: 'Shield Capacity Penalty', exact: true })
      const explosion = effects.getByRole('button', { name: 'Explosion Velocity Penalty', exact: true })
      await ui(shield).toHaveAttribute('aria-pressed', 'false')
      expect((await exchanges()).at(-1)).toMatchObject({
        request: { schemaVersion: 'pilot-plan-v2', items, pilotMode: 'untrained' },
        response: { boosterEffects: [{ item: items[1], status: 'available' }] },
      })
      await ui(status).toHaveText(t('en', 'loadouts.analysisNeedsPilot'))
      const fittingBefore = await fitCount()

      await selector.selectOption('roster:public-pilot')
      await ui(status.locator('strong')).toHaveText(t('en', 'loadouts.analysisComplete', { requested: 2, evaluated: 2 }))
      await ui(status.locator('.analysis-prerequisites')).toHaveText(t('en', 'loadouts.analysisPrerequisitesMet'))
      await ui(analysis).toContainText(t('en', 'loadouts.analysisPilotScope', { version: lock.engineVersion, name: pilot.name }))
      expect((await exchanges()).at(-1)).toMatchObject({
        request: { schemaVersion: 'pilot-plan-v2', items, pilotMode: 'profile', profile },
        response: { prerequisiteStatus: 'satisfied', coverage: { status: 'complete', evaluatedSlots: 2 }, selected: null },
      })
      await selector.selectOption('untrained')
      await ui(status.locator('.analysis-prerequisites')).toHaveText(t('en', 'loadouts.analysisPrerequisitesUnmet'))
      await ui(analysis).toContainText(t('en', 'loadouts.analysisUntrainedScope', { version: lock.engineVersion }))
      expect((await exchanges()).at(-1)).toMatchObject({
        request: { items, pilotMode: 'untrained', profile: { defaultLevel: 0, levels: {} } },
        response: { prerequisiteStatus: 'unsatisfied', coverage: { status: 'complete' }, selected: null },
      })
      expect(await fitCount()).toBe(fittingBefore)
      const pngs = resolve('test-results', 'host-catalog-localization')
      await mkdir(pngs, { recursive: true })
      // Capture the offscreen compositor's bitmap while it belongs to the
      // paint event. An initial invalidation can emit an empty frame.
      const browserWindow = await app.browserWindow(page)
      const capture = async (file: string) => {
        await page.evaluate(async () => {
          await document.fonts.ready
          await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
        })
        const png = await browserWindow.evaluate((window, file) => {
          if (window.isVisible()) throw new Error('Expected the analysis window to stay hidden')
          const contents: Electron.WebContents = window.webContents
          if (!contents.isOffscreen()) throw new Error('Expected offscreen analysis capture')
          return new Promise<string>((resolve, reject) => {
            const paint = (_event: Electron.Event, _dirty: Electron.Rectangle, image: Electron.NativeImage) => {
              if (image.isEmpty()) return
              clearTimeout(deadline)
              contents.off('paint', paint)
              resolve(image.toPNG().toString('base64'))
            }
            const deadline = setTimeout(() => {
              contents.off('paint', paint)
              reject(new Error(`Timed out waiting for analysis evidence: ${file}`))
            }, 5000)
            contents.on('paint', paint)
            contents.invalidate()
          })
        }, file)
        const image = Buffer.from(png, 'base64')
        await writeFile(join(directory, file), image, { flag: 'wx' })
        await writeFile(join(pngs, file), image)
      }
      await analysis.scrollIntoViewIfNeeded()
      await capture('plan-analysis-untrained.png')
      await shield.click()
      await explosion.click({ button: 'right' })
      await effects.getByRole('menuitem', { name: t('en', 'loadouts.effectEnable') }).click()
      await ui(explosion).toBeFocused()
      await ui(shield).toHaveAttribute('aria-pressed', 'true')
      await ui(explosion).toHaveAttribute('aria-pressed', 'true')
      await ui(effects).toContainText(t('en', 'loadouts.effectsCount', { selected: 2, total: 4 }))
      await ui(dialog.getByRole('button', { name: t('en', 'loadouts.apply'), exact: true })).toBeDisabled()
      await ui(status.locator('strong')).toHaveText(t('en', 'loadouts.analysisComplete', { requested: 2, evaluated: 2 }))
      expect((await exchanges()).at(-1)).toMatchObject({
        request: { items: [items[0], { ...items[1], enabledSideEffects: [2737, 2749] }] },
        response: { boosterEffects: [{ effects: expect.arrayContaining([
          expect.objectContaining({ effectId: 2737, enabled: true }),
          expect.objectContaining({ effectId: 2749, enabled: true }),
        ]) }] },
      })
      expect(await fitCount()).toBe(fittingBefore)
      await dialog.getByRole('button', { name: t('en', 'workbenchTitle.close'), exact: true }).click()
      await ui(dialog).not.toBeVisible()

      await page.evaluate(() => { location.hash = '#characters' })
      await page.locator('#plans-tab').click()
      const panel = page.locator('#plans-panel')
      await panel.locator('.plan-list button').filter({ hasText: 'Partial public plan' }).click()
      const partial = panel.locator('.plan-analysis')
      await ui(partial.locator('.analysis-status strong')).toHaveText(t('en', 'loadouts.analysisPartial', { requested: 2, evaluated: 1 }))
      await ui(partial.locator('.analysis-prerequisites')).toHaveText(t('en', 'loadouts.analysisPrerequisitesUnknown'))
      await ui(partial).toContainText('PLAN_SLOT_MISMATCH')
      await ui(partial).toContainText(t('en', 'loadouts.analysisSimulation'))
      await ui(panel.getByRole('button', { name: 'Shield Capacity Penalty', exact: true })).toHaveAttribute('aria-pressed', 'false')
      expect((await exchanges()).at(-1)).toMatchObject({
        request: { items: library.plans[1]!.items, pilotMode: 'profile', profile },
        response: { coverage: { status: 'partial', requestedSlots: 2, evaluatedSlots: 1 }, selected: null },
      })
      expect(await page.evaluate(key => localStorage.getItem(key), LOADOUT_KEY)).toBe(raw)
      expect(errors).toEqual([])
      evidence.exchanges = await exchanges()
      await partial.scrollIntoViewIfNeeded()
      await capture('plan-analysis-partial.png')
      await panel.locator('.plan-list button').filter({ hasText: 'Empty public plan' }).click()
      const empty = panel.locator('.plan-analysis')
      await ui(empty.locator('.analysis-status strong')).toHaveText(t('en', 'loadouts.analysisComplete', { requested: 0, evaluated: 0 }))
      await ui(empty.locator('.analysis-prerequisites')).toHaveText(t('en', 'loadouts.analysisNoRequirements'))
      expect((await exchanges()).at(-1)).toMatchObject({
        request: { items: [], pilotMode: 'untrained' },
        response: { coverage: { status: 'complete', requestedSlots: 0, evaluatedSlots: 0 }, prerequisites: [], selected: null },
      })
      expect(errors).toEqual([])
      evidence.exchanges = await exchanges()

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
