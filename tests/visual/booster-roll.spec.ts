import { expect, test } from '@playwright/test'
import capture from '../fixtures/booster-plan-roll.json' with { type: 'json' }
import { t } from '../../src/lib/i18n/keyed/messages'

test('retired booster roll replies leave both draft owners and the saved library unchanged', async ({ page }) => {
  const pilot = { name: 'Synthetic pilot', profile: capture.request.plan.profile }
  const plan = { id: 'roll', name: 'Synthetic roll draft', items: capture.request.plan.items, pilot }
  const raw = JSON.stringify({ version: 1, revision: 1, plans: [plan] })
  await page.addInitScript(bytes => {
    localStorage.setItem('fitlab-language', 'en')
    localStorage.setItem('fitlab.theme', 'light')
    localStorage.setItem('newfitlab.gui.loadouts.v1', bytes)
  }, raw)
  await page.goto('/#characters')
  await page.evaluate(async ({ data, plan }) => {
    const storePath = '/src/lib/workbench/store.svelte.ts', draftPath = '/src/lib/loadouts/draft.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ storePath)
    const { loadoutDrafts } = await import(/* @vite-ignore */ draftPath)
    const unavailable = async () => ({ status: 'unavailable', reason: 'synthetic' })
    workbench.catalogClient = { source: 'unavailable', search: async () => ({ source: 'unavailable', items: [] }),
      type: unavailable, charges: unavailable, rack: unavailable, requirements: unavailable, loadout: unavailable }
    const fitting = loadoutDrafts.fitting
    fitting.plan = { ...structuredClone(plan), id: 'inactive', name: 'Inactive fitting draft' }
    fitting.baseline = JSON.stringify(fitting.plan)
    const start = () => new Promise((resolve, reject) => {
      Object.assign(window, { finishRoll: (result = data) => resolve(result),
        failRoll: () => reject(new Error('Synthetic failed reply')) })
    })
    workbench.engineClient = { evaluateFit: async () => { throw new Error('Synthetic unavailable') }, rollBoosters: start }
  }, { data: capture.response, plan })
  await page.locator('#plans-tab').click()
  const panel = page.locator('#plans-panel')
  await panel.locator('.plan-list button').filter({ hasText: plan.name }).click()
  const roll = panel.getByRole('region', { name: t('en', 'loadouts.rollHeading') })
  const apply = panel.getByRole('button', { name: t('en', 'loadouts.apply'), exact: true })
  const button = roll.getByRole('button', { name: t('en', 'loadouts.rollAll'), exact: true })
  await button.click()
  await expect(roll.getByRole('status')).toHaveText(t('en', 'loadouts.rollBusy'))
  await expect(panel.getByRole('button', { name: t('en', 'characters.save'), exact: true })).toBeDisabled()
  await page.locator('#skills-tab').click()
  await page.locator('#plans-tab').click()
  await expect(button).toBeEnabled()
  const state = await page.evaluate(async () => {
    ;(window as unknown as { finishRoll: () => void }).finishRoll()
    // Let the real asynchronous continuation finish before checking either owner.
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    const draftPath = '/src/lib/loadouts/draft.svelte.ts'
    const { loadoutDrafts } = await import(/* @vite-ignore */ draftPath)
    return JSON.parse(JSON.stringify({ plan: loadoutDrafts.characters.plan, dirty: loadoutDrafts.characters.dirty,
      other: loadoutDrafts.fitting.plan, bytes: localStorage.getItem('newfitlab.gui.loadouts.v1') }))
  })
  expect(state).toEqual({ plan, dirty: false, other: { ...plan, id: 'inactive', name: 'Inactive fitting draft' }, bytes: raw })
  await expect(roll.getByRole('status')).toBeEmpty()
  await expect(roll.getByText(t('en', 'loadouts.rollReceipt'), { exact: true })).toHaveCount(0)
  await expect(apply).toBeDisabled()
  await button.click()
  await page.evaluate(expectedData => {
    const fixture = window as unknown as { finishRoll: (value: unknown) => void }
    fixture.finishRoll({ schemaVersion: 'booster-plan-roll-v1', status: 'stale', reason: 'dataMismatch',
      loadedData: { ...expectedData, dataBuild: expectedData.dataBuild + 1 } })
  }, capture.request.expectedData)
  await expect(roll.getByRole('status')).toHaveText(t('en', 'loadouts.rollDataChanged'))
  await button.click()
  await page.evaluate(() => { (window as unknown as { failRoll: () => void }).failRoll() })
  await expect(roll.getByRole('status')).toHaveText(t('en', 'loadouts.rollFailed'))
  await expect(roll.getByText(t('en', 'loadouts.rollReceipt'), { exact: true })).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem('newfitlab.gui.loadouts.v1'))).toBe(raw)
})
