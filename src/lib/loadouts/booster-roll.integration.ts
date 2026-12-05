import { expect as ui } from '@playwright/test'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { fixtureElectron } from '../../../tests/helpers/fixture-electron'
import { hiddenElectronPng } from '../../../tests/helpers/hidden-electron-png'
import { cleanupActiveOwnedElectron, runOwnedElectron, type TeardownRecord } from '../../../tests/helpers/owned-electron'
import type { BoosterRollRequest, BoosterRolled, BoosterVerification, BoosterVerifyRequest } from '../engine/booster-plan-roll'
import { t } from '../i18n/keyed/messages'
import { LOADOUT_KEY, type LoadoutLibrary } from './model'

afterEach(cleanupActiveOwnedElectron)

it('rolls and replays with the real Host in both plan editors, preserving the saved receipt across desktop restart', async () => {
  const output = resolve('output')
  await mkdir(output, { recursive: true })
  const directory = await mkdtemp(join(output, 'plan-booster-native-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_DEV_URL; delete env.FITLAB_MARKET_CONSENT
  env.FITLAB_GUI_DATA_ROOT = join(directory, 'synthetic-profile')
  env.FITLAB_TEST_OFFSCREEN_CAPTURE = '1'
  const records: TeardownRecord[] = []
  type Exchange =
    | { method: 'plan.rollBoosters'; request: BoosterRollRequest; response: BoosterRolled }
    | { method: 'plan.verifyBoosterReceipt'; request: BoosterVerifyRequest; response: BoosterVerification }
  const evidence: { records: TeardownRecord[]; exchanges?: Exchange[]; reopenedExchanges?: Exchange[]; error?: string } = { records }
  const pilot = { name: 'Synthetic roll snapshot', profile: { defaultLevel: 0, levels: { 3300: 0, 3405: 1, 3411: 2, 25530: 5 } } }
  const target = { kind: 'booster', slot: 1, typeId: 9950 } as const
  const other = { kind: 'booster', slot: 2, typeId: 15466, enabledSideEffects: [2736] } as const
  const library: LoadoutLibrary = { version: 1, revision: 1, plans: [
    { id: 'native-roll', name: 'Synthetic roll plan', pilot, items: [
      { kind: 'implant', slot: 8, typeId: 27147 }, { ...target, enabledSideEffects: [2737] }, {
      ...other, enabledSideEffects: [...other.enabledSideEffects],
    }] },
    { id: 'native-other', name: 'Synthetic other plan', pilot, items: [target] },
    { id: 'native-legacy', name: 'Synthetic legacy plan', items: [] },
  ] }
  const raw = JSON.stringify(library)
  const launch = () => fixtureElectron.launch({ args: [resolve('tests/fixtures/quiet-desktop.cjs')], env })
  const teardown = { onRecord: (record: TeardownRecord) => records.push(record) }
  try {
    const { committed, receipt, reopenedItems } = await runOwnedElectron(launch, async app => {
      const page = await app.firstWindow()
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.stack ?? error.message))
      await page.route('https://images.evetech.net/**', route => route.abort())
      await page.waitForURL(/\/dist\/desktop\.html(?:#.*)?$/, { waitUntil: 'domcontentloaded' })
      await page.evaluate(({ key, raw }) => {
        localStorage.setItem('fitlab-language', 'en')
        localStorage.setItem(key, raw)
      }, { key: LOADOUT_KEY, raw })
      await page.reload()
      await page.locator('.library-row').first().click()
      await ui(page.locator('#engine-status')).toHaveText(t('en', 'fit.available'))
      const fitCount = () => app.evaluate(() => (globalThis as unknown as { pilotExchanges: unknown[] }).pilotExchanges.length)
      const exchanges = () => app.evaluate(() => (globalThis as unknown as { boosterRollExchanges: Exchange[] }).boosterRollExchanges)
      const before = await fitCount()
      const saved = () => page.evaluate(key => localStorage.getItem(key), LOADOUT_KEY)
      await page.locator('#implant-config').click()
      await page.locator('#plan-picker .loadout-manage').click()
      const dialog = page.locator('.loadout-dialog')
      const roll = dialog.getByRole('region', { name: t('en', 'loadouts.rollHeading') })
      await dialog.getByRole('button', { name: t('en', 'loadouts.rollSlot', { slot: 1 }), exact: true }).press('Enter')
      await ui(roll.getByRole('status')).toHaveText(t('en', 'loadouts.rollComplete'))
      evidence.exchanges = await exchanges()
      const first = evidence.exchanges.at(-1)
      expect(first).toMatchObject({ method: 'plan.rollBoosters', request: { target, plan: { profile: pilot.profile } },
        response: { status: 'rolled', resultPlan: { items: expect.arrayContaining([other]) } } })
      if (first?.method !== 'plan.rollBoosters') throw new Error('Missing real roll')
      expect(first.request).not.toHaveProperty('seed')
      expect(first.response.receipt.payload.doses).toHaveLength(1)
      expect(first.response.receipt.payload.doses[0]).toMatchObject({ item: target, durationSeconds: 2268 })
      expect(await saved()).toBe(raw)
      const verify = roll.getByRole('button', { name: t('en', 'loadouts.rollVerify'), exact: true })
      await verify.click()
      await ui(roll.getByRole('status')).toContainText(t('en', 'loadouts.rollReplayVerified'))
      await ui(roll.getByRole('status')).toContainText(t('en', 'loadouts.rollMatches'))
      await ui(dialog.getByRole('button', { name: t('en', 'loadouts.apply'), exact: true })).toBeDisabled()
      await ui(dialog.getByText(t('en', 'loadouts.effectsFittingUnsupported'), { exact: true })).toBeVisible()
      expect(await fitCount()).toBe(before)
      await dialog.getByRole('button', { name: t('en', 'characters.save'), exact: true }).click()
      await ui(dialog.locator('.plan-action-status')).toHaveText(t('en', 'loadouts.saved'))
      const committed = await saved()
      if (!committed) throw new Error('Missing saved plan library')
      const plans = (JSON.parse(committed) as LoadoutLibrary).plans
      const savedPlan = plans[0]!
      expect(savedPlan.boosterReceipt).toEqual(first.response.receipt)
      expect(savedPlan.pilot).toEqual(pilot)
      const reopenedItems = first.response.resultPlan.items.map(({ enabledSideEffects, ...item }) =>
        enabledSideEffects?.length ? { ...item, enabledSideEffects: [...enabledSideEffects].sort((a, b) => a - b) } : item)
      expect(savedPlan.items).toEqual(expect.arrayContaining(reopenedItems))
      expect(savedPlan.items).toHaveLength(reopenedItems.length)
      expect(plans.slice(1)).toEqual(library.plans.slice(1))
      await dialog.getByRole('combobox', { name: t('en', 'loadouts.calculationPilot') }).selectOption('untrained')
      await ui(roll.getByRole('status')).not.toContainText(t('en', 'loadouts.rollMatches'))
      await verify.click()
      await ui(roll.getByRole('status')).toContainText(t('en', 'loadouts.rollReplayVerified'))
      await ui(roll.getByRole('status')).toContainText(t('en', 'loadouts.rollDiffers'))
      await roll.locator('summary').click()
      await ui(roll.locator('code')).toHaveText(first.response.receipt.receiptHash)
      await roll.evaluate(node => node.scrollIntoView({ block: 'end', behavior: 'instant' }))
      await ui(roll.getByRole('status')).toBeInViewport()
      await hiddenElectronPng(app, page, directory, 'plan-booster-receipt.png')
      await dialog.getByRole('button', { name: t('en', 'workbenchTitle.close'), exact: true }).click()
      await ui(dialog).not.toBeVisible()

      await page.evaluate(() => { location.hash = '#characters' })
      await page.locator('#plans-tab').click()
      const panel = page.locator('#plans-panel')
      await panel.locator('.plan-list button').filter({ hasText: 'Synthetic other plan' }).click()
      const characterRoll = panel.getByRole('region', { name: t('en', 'loadouts.rollHeading') })
      await characterRoll.getByRole('button', { name: t('en', 'loadouts.rollAll') }).click()
      await ui(characterRoll.getByRole('status')).toHaveText(t('en', 'loadouts.rollComplete'))
      await characterRoll.getByRole('button', { name: t('en', 'loadouts.rollVerify') }).click()
      await ui(characterRoll.getByRole('status')).toContainText(t('en', 'loadouts.rollMatches'))
      evidence.exchanges = await exchanges()
      expect(evidence.exchanges.map(exchange => exchange.method)).toEqual([
        'plan.rollBoosters', 'plan.verifyBoosterReceipt', 'plan.verifyBoosterReceipt', 'plan.rollBoosters', 'plan.verifyBoosterReceipt',
      ])
      expect(evidence.exchanges[3]?.request).toMatchObject({ target: null, plan: { items: [target], profile: pilot.profile } })
      expect(await saved()).toBe(committed)
      expect(errors).toEqual([])
      const quit = page.locator('#loadout-quit-dialog')
      const discard = quit.locator('[data-loadout-quit-choice="discard"]')
      await page.locator('.window-close').click()
      await ui(quit).toContainText('Synthetic roll plan')
      await discard.click()
      await ui(quit).toContainText('Synthetic other plan')
      await quit.locator('[data-loadout-quit-choice="cancel"]').click()
      await ui(quit).not.toBeVisible()
      await ui(characterRoll.getByRole('status')).toContainText(t('en', 'loadouts.rollMatches'))
      expect(await saved()).toBe(committed)
      const closed = app.waitForEvent('close')
      await page.locator('.window-close').click()
      await ui(quit).toContainText('Synthetic roll plan')
      await discard.click()
      await ui(quit).toContainText('Synthetic other plan')
      await discard.click()
      await closed
      return { committed, receipt: first.response.receipt, reopenedItems }
    }, teardown)

    await runOwnedElectron(launch, async app => {
      const page = await app.firstWindow()
      await page.route('https://images.evetech.net/**', route => route.abort())
      await page.waitForURL(/\/dist\/desktop\.html(?:#.*)?$/, { waitUntil: 'domcontentloaded' })
      const saved = () => page.evaluate(key => localStorage.getItem(key), LOADOUT_KEY)
      expect(await saved()).toBe(committed)
      await page.locator('.library-row').first().click()
      await ui(page.locator('#engine-status')).toHaveText(t('en', 'fit.available'))
      const fitCount = () => app.evaluate(() => (globalThis as unknown as { pilotExchanges: unknown[] }).pilotExchanges.length)
      const before = await fitCount()
      await page.locator('#implant-config').click()
      await page.locator('#plan-picker .loadout-manage').click()
      const dialog = page.locator('.loadout-dialog')
      await ui(dialog.locator('.plan-name-row h2')).toHaveText('Synthetic roll plan')
      const roll = dialog.getByRole('region', { name: t('en', 'loadouts.rollHeading') })
      await roll.getByRole('button', { name: t('en', 'loadouts.rollVerify'), exact: true }).click()
      await ui(roll.getByRole('status')).toContainText(t('en', 'loadouts.rollReplayVerified'))
      await ui(roll.getByRole('status')).toContainText(t('en', 'loadouts.rollMatches'))
      evidence.reopenedExchanges = await app.evaluate(() => (globalThis as unknown as { boosterRollExchanges: Exchange[] }).boosterRollExchanges)
      expect(evidence.reopenedExchanges).toHaveLength(1)
      expect(evidence.reopenedExchanges[0]).toMatchObject({
        method: 'plan.verifyBoosterReceipt',
        request: { receipt, currentPlan: { profile: pilot.profile, items: expect.arrayContaining(reopenedItems) } },
        response: { receiptHash: receipt.receiptHash, status: 'verified', currentPlanMatch: 'matches' },
      })
      // The untouched second booster keeps an explicit effect, regardless of
      // the first booster's stochastic outcome. Neither effect is fit input.
      await ui(dialog.getByRole('button', { name: t('en', 'loadouts.apply'), exact: true })).toBeDisabled()
      await ui(dialog.getByText(t('en', 'loadouts.effectsFittingUnsupported'), { exact: true })).toBeVisible()
      expect(await fitCount()).toBe(before)
      expect(await saved()).toBe(committed)
      const closed = app.waitForEvent('close')
      await page.locator('.window-close').click()
      await closed
    }, teardown)
    expect(records).toHaveLength(2)
    for (const record of records) {
      expect(record).toMatchObject({ forced: false, exitObserved: true, exitCode: 0, cleanupErrors: [] })
    }
  } catch (error) { evidence.error = String(error); throw error }
  finally {
    await cleanupActiveOwnedElectron()
    await writeFile(join(directory, 'actual.json'), JSON.stringify(evidence, null, 2), { flag: 'wx' })
    console.info('Retained native booster roll evidence:', directory)
  }
}, 60000)
