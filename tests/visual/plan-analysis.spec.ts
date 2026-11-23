import { expect, test, type Page } from '@playwright/test'
import type { PlanAnalysis, PlanAnalysisRequest } from '../../src/lib/engine/plan-analysis-types'
import { t } from '../../src/lib/i18n/keyed/messages'

type Pending = { input: PlanAnalysisRequest; resolve: (value: PlanAnalysis) => void; reject: (reason: Error) => void }
declare global { interface Window { planAnalysisCalls: Pending[] } }
const profile = { defaultLevel: 1, levels: { 3405: 0, 3411: 2 } }

async function installClient(page: Page) {
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    workbench.catalogClient = { source: 'unavailable', search: async () => ({ source: 'unavailable', items: [] }),
      type: async () => ({ status: 'unavailable', reason: 'synthetic fixture' }),
      charges: async () => ({ status: 'unavailable', reason: 'synthetic fixture' }),
      rack: async () => ({ status: 'unavailable', reason: 'synthetic fixture' }),
      requirements: async () => ({ status: 'unavailable', reason: 'synthetic fixture' }),
      loadout: async () => ({ status: 'unavailable', reason: 'synthetic fixture' }),
    }
    window.planAnalysisCalls ??= []
    workbench.engineClient = {
      evaluateFit: workbench.engineClient.evaluateFit.bind(workbench.engineClient),
      analyzePlan: (input: PlanAnalysisRequest) => new Promise<PlanAnalysis>((resolve, reject) => {
        window.planAnalysisCalls.push({ input, resolve, reject })
      }),
    }
  })
}

async function answer(page: Page, index: number, outcome: 'partial-unknown' | 'partial-satisfied' | 'complete' | 'error') {
  await page.evaluate(({ index, outcome }) => {
    const call = window.planAnalysisCalls[index]!
    if (outcome === 'error') { call.reject(new Error('synthetic analysis failure')); return }
    const partial = outcome === 'partial-unknown' || outcome === 'partial-satisfied'
    const count = call.input.items.length
    call.resolve({
      engineVersion: 'synthetic', dataBuild: 3503375, dataSourceSha256: 'a'.repeat(64),
      schemaVersion: 'pilot-plan-v1', scope: 'independentPilotPlanStatic', planHash: 'b'.repeat(64),
      pilot: { mode: call.input.pilotMode, profileHash: 'c'.repeat(64) },
      coverage: partial
        ? { status: 'partial', requestedSlots: 2, admittedSlots: 1, evaluatedSlots: 1 }
        : { status: 'complete', requestedSlots: count, admittedSlots: count, evaluatedSlots: count },
      prerequisiteStatus: outcome === 'partial-unknown' ? 'unknown' : 'satisfied', prerequisites: [], selected: null,
      issues: partial
        ? [{ severity: 'error', code: 'PLAN_SLOT_MISMATCH', path: 'implant:2', message: 'Synthetic slot mismatch' }]
        : [],
    })
  }, { index, outcome })
}

for (const owner of ['characters', 'fitting'] as const) for (const theme of ['dark', 'light']) {
  test(`whole-plan analysis ${owner}/${theme} follows the active draft, pilot and client`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    await page.addInitScript(({ profile, theme }) => {
      localStorage.setItem('fitlab-language', 'en')
      localStorage.setItem('fitlab.theme', theme)
      localStorage.setItem('newfitlab.gui.loadouts.v1', JSON.stringify({ version: 1, revision: 1, plans: [
        { id: 'test-plan', name: 'Synthetic analysis plan', items: [
          { kind: 'implant', slot: 2, typeId: 2082 }, { kind: 'booster', slot: 1, typeId: 9950 },
        ] },
        { id: 'other-plan', name: 'Other saved plan', items: [] },
      ] }))
      localStorage.setItem('newfitlab.gui.characters.v1', JSON.stringify({ folders: [], characters: [
        { id: 'plan-pilot', name: 'Calculation profile', folder: '', profile },
      ] }))
    }, { profile, theme })
    await page.goto(owner === 'characters' ? '/#characters' : '/#library')
    if (owner === 'fitting') await page.locator('.library-row').first().click()
    await installClient(page)
    const open = async () => {
      if (owner === 'characters') await page.locator('#plans-tab').click()
      else {
        await page.locator('#implant-config').click()
        await page.locator('#plan-picker .loadout-manage').click()
      }
    }
    await open()
    const root = page.locator(owner === 'characters' ? '#plans-panel .connected-plans' : '.loadout-dialog')
    const status = root.locator('.plan-analysis').getByRole('status')
    const pilot = root.getByRole('combobox', { name: t('en', 'loadouts.calculationPilot') })
    const requests = () => page.evaluate(() => window.planAnalysisCalls.map(call => call.input))
    const savedBytes = () => page.evaluate(() => localStorage.getItem('newfitlab.gui.loadouts.v1'))
    const original = await savedBytes()
    await expect(status).toHaveText(t('en', 'loadouts.analysisNeedsPilot'))
    expect(await requests()).toEqual([])
    await pilot.selectOption('roster:plan-pilot')
    await expect(status).toHaveText(t('en', 'loadouts.analysisQuerying'))
    await expect.poll(async () => (await requests()).length).toBe(1)
    expect((await requests())[0]).toMatchObject({ pilotMode: 'profile', profile })

    await pilot.selectOption('untrained')
    await expect.poll(async () => (await requests()).length).toBe(2)
    expect((await requests())[1]).toMatchObject({ pilotMode: 'untrained', profile: { defaultLevel: 0, levels: {} } })
    await answer(page, 0, 'complete')
    await expect(status).toHaveText(t('en', 'loadouts.analysisQuerying'))
    await answer(page, 1, theme === 'dark' ? 'partial-unknown' : 'partial-satisfied')
    await expect(status.locator('strong')).toHaveText(t('en', 'loadouts.analysisPartial', { requested: 2, evaluated: 1 }))
    await expect(status.locator('.analysis-prerequisites')).toHaveText(t('en', theme === 'dark'
      ? 'loadouts.analysisPrerequisitesUnknown' : 'loadouts.analysisEvaluatedRequirementsMet'))
    await expect(status.getByText(t('en', 'loadouts.analysisPrerequisitesMet'), { exact: true })).toHaveCount(0)
    await expect(root.locator('.plan-analysis')).toContainText('PLAN_SLOT_MISMATCH')
    await expect(root.locator('.plan-analysis')).toContainText(t('en', 'loadouts.analysisSimulation'))

    await pilot.selectOption('roster:plan-pilot')
    await expect.poll(async () => (await requests()).length).toBe(3)
    await installClient(page)
    await expect.poll(async () => (await requests()).length).toBe(4)
    await answer(page, 2, 'error')
    await expect(status).toHaveText(t('en', 'loadouts.analysisQuerying'))
    await answer(page, 3, 'error')
    await expect(status).toHaveText(t('en', 'loadouts.analysisError'))

    await pilot.selectOption('untrained')
    await expect.poll(async () => (await requests()).length).toBe(5)
    if (owner === 'characters') await page.locator('#skills-tab').click()
    else await page.keyboard.press('Escape')
    await expect(status).toBeHidden()
    await answer(page, 4, 'complete')
    await open()
    await expect(status).toHaveText(t('en', 'loadouts.analysisQuerying'))
    await expect.poll(async () => (await requests()).length).toBe(6)
    await root.getByRole('button', { name: t('en', 'loadouts.remove', { typeId: 2082 }) }).click()
    await expect.poll(async () => (await requests()).length).toBe(7)
    expect((await requests())[6]?.items).toEqual([{ kind: 'booster', slot: 1, typeId: 9950 }])
    await answer(page, 5, 'error')
    await expect(status).toHaveText(t('en', 'loadouts.analysisQuerying'))
    await root.locator('.plan-list button').filter({ hasText: 'Other saved plan' }).click()
    await page.locator('.plan-confirm[open]').getByRole('button', { name: t('en', 'characters.confirm'), exact: true }).click()
    await answer(page, 6, 'complete')
    await expect(status).toHaveText(t('en', 'loadouts.analysisNeedsPilot'))
    expect((await requests()).length).toBe(7)
    await pilot.selectOption('untrained')
    await expect.poll(async () => (await requests()).length).toBe(8)
    expect((await requests())[7]?.items).toEqual([])
    await answer(page, 7, 'complete')
    await expect(status.locator('strong')).toHaveText(t('en', 'loadouts.analysisComplete', { requested: 0, evaluated: 0 }))
    await expect(status.locator('.analysis-prerequisites')).toHaveText(t('en', 'loadouts.analysisNoRequirements'))
    expect(await savedBytes()).toBe(original)
  })
}
