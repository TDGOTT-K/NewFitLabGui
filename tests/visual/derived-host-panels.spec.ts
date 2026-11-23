import { expect, test, type Page } from '@playwright/test'
import { syntheticUsage, syntheticAverage, syntheticDiscrete, syntheticTurret, syntheticMissile, syntheticMissileNotAdmitted } from '../../src/lib/engine/derived.synthetic'
import { t } from '../../src/lib/i18n/keyed/messages'
import type { Language } from '../../src/lib/i18n/languages'
import type { FitInput } from '../../src/lib/engine/types'

// Explicit isolated protocol/display fixtures, never represented as real Host calculations.
// Real endpoint/main/preload/save/restart acceptance is separate and requires the reviewed runtime.
if (process.env.FITLAB_DERIVED_BASE_URL) test.use({ baseURL: process.env.FITLAB_DERIVED_BASE_URL })
async function prepare(page: Page, theme: string) {
  page.on('pageerror', error => console.error('Derived fixture page error:', error.message))
  await page.addInitScript(theme => {
    localStorage.setItem('fitlab.theme', theme)
    // Presence gates the live-only UI. All actual display inputs below are clearly synthetic.
    Object.defineProperty(window, 'fitlabEngine', { value: {}, configurable: true })
  }, theme)
  await page.route('https://images.evetech.net/**', route => route.abort())
  await page.goto('/#library')
  await page.locator('.library-row').click()
  // Reuse the App's exact module identity, including any HMR version in a private
  // source run. Importing an unversioned duplicate would mutate an unmounted store.
  await page.evaluate(async () => {
    const source = await (await fetch('/src/App.svelte')).text()
    const path = /import\s*\{\s*workbench\s*\}\s*from\s*["']([^"']+)["']/.exec(source)?.[1]
    const languagePath = /import\s*\{\s*language,\s*t\s*\}\s*from\s*["']([^"']+)["']/.exec(source)?.[1]
    if (!path || !languagePath) throw new Error('Synthetic fixture cannot locate the mounted App modules')
    ;(window as unknown as { derivedStorePath: string }).derivedStorePath = path
    ;(window as unknown as { derivedLanguagePath: string }).derivedLanguagePath = languagePath
  })
  await page.evaluate(async fixtures => {
    const path = (window as unknown as { derivedStorePath: string }).derivedStorePath, { workbench } = await import(/* @vite-ignore */ path)
    const control = window as unknown as { derivedCalls: Record<string, number>; releaseDerived: () => void }
    control.derivedCalls = {}
    const count = (key: string) => { control.derivedCalls[key] = (control.derivedCalls[key] ?? 0) + 1 }
    const available = <T,>(value: T) => ({ status: 'available' as const, value })
    workbench.catalogClient = { source: 'engine', search: async () => ({ source: 'engine', items: [] }),
      type: async (typeId: number) => available({ typeId, name: 'SYNTHETIC CONTRACT FIXTURE', englishName: 'SYNTHETIC CONTRACT FIXTURE', groupId: 1, path: [] }),
      rack: async () => available('high'), requirements: async () => available([]), charges: async () => available([]),
      states: async () => available(['active']), layout: async () => available({ source: 'engine', racks: { high: 2, med: 0, low: 0, rig: 0, sub: 0 } }),
    }
    workbench.fitting.input.modules = [{ rack: 'high', index: 0, typeId: 1, state: 'active' }]
    workbench.engineClient = {
      evaluateFit: async () => { count('fit'); return { items: {}, stats: { 'dps.total': 123, 'cap.recharge_s': 42, 'speed.max': 0 },
        statInfo: {
          'cap.recharge_s': { scale: 's', unitId: 123, unit: { displayName: { en: 'SYNTHETIC OUTPUT SECONDS' } },
            provenance: { traits: ['scaled'], sourceAttributes: [{ attributeId: 55, name: 'rechargeRate', unitId: 101 }] } },
          'speed.max': { scale: 'm/s', unitId: 10, unit: { displayName: { en: 'SYNTHETIC OUTPUT SPEED' } },
            provenance: { traits: ['direct'], sourceAttributes: [{ attributeId: 37, name: 'maxVelocity', unitId: 11 }] } },
        }, issues: [], unsupported: ['cap.stability', 'damage.applied', 'fighters'] } },
      capacitorUsage: async () => { count('usage'); return fixtures.syntheticUsage },
      capacitorAverage: async () => { count('average'); return fixtures.syntheticAverage },
      capacitorDiscrete: async () => { count('discrete'); return fixtures.syntheticDiscrete },
      turretApplication: async (_fit: unknown, modulePath: string, target: unknown) => { count('turret'); return { ...fixtures.syntheticTurret, modulePath, target } },
      missileApplication: async (_fit: unknown, modulePath: string, target: unknown) => { count('missile'); return { ...fixtures.syntheticMissile, source: { ...fixtures.syntheticMissile.source, modulePath }, target } },
    }
  }, { syntheticUsage, syntheticAverage, syntheticDiscrete, syntheticTurret, syntheticMissile })
  await expect(page.locator('[data-derived="usage"]')).toHaveText('0 GJ/s').catch(async error => {
    console.error('Synthetic preparation state:', await page.evaluate(async () => {
      const path = (window as unknown as { derivedStorePath: string }).derivedStorePath, { workbench } = await import(/* @vite-ignore */ path)
      return { calls: (window as unknown as { derivedCalls: unknown }).derivedCalls, version: workbench.computation.inputVersion,
        evaluation: workbench.computation.evaluation, applicationTarget: workbench.applicationTarget,
        capacitor: workbench.derived.capacitor, input: workbench.input, status: document.querySelector('#engine-status')?.textContent }
    }))
    throw error
  })
}
async function snapshot(page: Page) {
  return page.evaluate(async () => {
    const path = (window as unknown as { derivedStorePath: string }).derivedStorePath, { workbench } = await import(/* @vite-ignore */ path)
    return JSON.stringify({ input: workbench.input, fit: workbench.fit, revision: workbench.revision,
      past: workbench.past, future: workbench.future, dirty: workbench.dirty })
  })
}
for (const theme of ['dark', 'light']) test(`post941 excluded selected missile stays unavailable with issues and no invented source (${theme})`, async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'Isolated synthetic protocol/display control, not a Host result')
  await prepare(page, theme)
  await page.evaluate(async value => {
    const path = (window as unknown as { derivedStorePath: string }).derivedStorePath, { workbench } = await import(/* @vite-ignore */ path)
    workbench.engineClient = { ...workbench.engineClient, missileApplication: async (_fit: unknown, _modulePath: string, target: unknown) => ({ ...value, target }) }
  }, syntheticMissileNotAdmitted)
  const before = await snapshot(page), panel = page.locator('#damage-application')
  await page.locator('.slot[data-rack="high"][data-index="0"]').click()
  for (const [name, value] of Object.entries({ signatureRadiusMeters: '10', rangeMeters: '0', angularSpeedRadPerSecond: '0', speedMetersPerSecond: '0' })) {
    await panel.locator(`input[name="${name}"]`).fill(value)
  }
  await panel.getByRole('button', { name: '应用目标条件', exact: true }).click()
  await expect(panel.locator('[data-application-source]')).toHaveText('high:0') // Input selection, not an admitted source claim.
  await expect(panel.locator('[data-application-status="missile"]')).toHaveText('unavailable · notAdmitted')
  await expect(panel.locator('[data-application-status="missile"]')).toHaveAttribute('data-source-admitted', 'false')
  await expect(panel.locator('[data-application-status="missile"]')).not.toHaveAttribute('data-source-path')
  await expect(panel.locator('[data-derived="missile-application"]')).toHaveText('暂不可用')
  await expect(panel.locator('[data-derived="missile-application"]')).not.toHaveAttribute('data-value')
  await expect(panel).toContainText('SYNTHETIC_EXCLUDED_SOURCE')
  await expect(page.locator('[data-derived="curve-unavailable"]')).toContainText('#943')
  expect(await snapshot(page)).toBe(before)
})
for (const theme of ['dark', 'light']) test(`derived panels: scoped summary, explicit targets and locale invariance (${theme})`, async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'New GUI behavior only, not reference capture')
  await prepare(page, theme)
  await expect(page.locator('[data-stat="cap.stability"]')).toHaveText('暂不可用')
  await expect(page.locator('[data-derived="average"]')).toHaveText('稳定 · 100%')
  await expect(page.locator('[data-derived="discrete"]')).toHaveText('模型内稳定 · 100%')
  await expect(page.locator('[data-derived="curve-unavailable"]')).toContainText('#943')
  await expect(page.locator('[data-stat="cap.recharge_s"]')).toHaveText('42 SYNTHETIC OUTPUT SECONDS')
  await expect(page.locator('[data-stat="speed.max"]')).toHaveText('0 SYNTHETIC OUTPUT SPEED')
  await expect(page.locator('#capacitor-derived svg')).toHaveCount(0)
  const before = await snapshot(page)
  const panel = page.locator('#damage-application')
  await panel.locator('input[name="signatureRadiusMeters"]').fill('10')
  await panel.locator('input[name="rangeMeters"]').fill('0')
  await panel.locator('input[name="angularSpeedRadPerSecond"]').fill('0')
  await panel.locator('input[name="speedMetersPerSecond"]').fill('0')
  await page.locator('.slot[data-rack="high"][data-index="0"]').click()
  await panel.getByRole('button', { name: '应用目标条件', exact: true }).click()
  await expect(page.locator('[data-application-status="turret"]')).toContainText('notAdmitted')
  await expect(page.locator('[data-application-status="missile"]')).toContainText('unsupported')
  await expect(page.locator('[data-derived="turret-application"]')).toHaveText('暂不可用')
  expect(await snapshot(page)).toBe(before)
  const calls = await page.evaluate(() => ({ ...(window as unknown as { derivedCalls: Record<string, number> }).derivedCalls }))
  for (const locale of ['en', 'ja', 'de', 'ru', 'fr', 'zh-TW', 'zh-CN'] as Language[]) {
    await page.evaluate(async locale => {
      const path = (window as unknown as { derivedLanguagePath: string }).derivedLanguagePath, { language } = await import(/* @vite-ignore */ path)
      language.set(locale)
    }, locale)
    await expect(panel.getByRole('button', { name: t(locale, 'derived.applyTarget'), exact: true })).toBeVisible()
    const failures = await page.locator('#ship-stats').evaluate(root => [...root.querySelectorAll('*')].flatMap(element =>
      element instanceof HTMLElement && element.checkVisibility({ checkVisibilityCSS: true }) && element.clientWidth > 0 &&
      element.scrollWidth > element.clientWidth ? [element.id || element.className || element.tagName] : []))
    expect(failures, `zero horizontal overflow (${locale})`).toEqual([])
    expect(await snapshot(page)).toBe(before)
    expect(await page.evaluate(() => (window as unknown as { derivedCalls: Record<string, number> }).derivedCalls)).toEqual(calls)
  }
  await panel.screenshot({ path: info.outputPath(`settings-derived-${theme}-target.png`) })
  // Editing conditions clears the applied lifetime immediately; no target inference/RPC on every keystroke.
  await panel.locator('input[name="rangeMeters"]').fill('1')
  await expect(page.locator('[data-application-status]')).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { derivedCalls: Record<string, number> }).derivedCalls)).toEqual(calls)
  await panel.getByRole('button', { name: '应用目标条件', exact: true }).click()
  await expect(page.locator('[data-application-status]')).toHaveCount(2)
  await panel.getByRole('button', { name: '清除目标', exact: true }).click()
  await expect(page.locator('[data-application-status]')).toHaveCount(0)
  await expect(page.locator('[data-stat="dps.total"]')).toHaveText('123 HP/s')
  expect(await snapshot(page)).toBe(before)
  await page.locator('#capacitor-derived').screenshot({ path: info.outputPath(`settings-derived-${theme}-capacitor.png`) })
})

test('target edits, source deselection, client replacement and clearing reject late application publications', async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'Synthetic reactive lifetime control only')
  await prepare(page, 'dark')
  await page.evaluate(async fixtures => {
    const path = (window as unknown as { derivedStorePath: string }).derivedStorePath, { workbench } = await import(/* @vite-ignore */ path)
    const control = window as unknown as { releaseApplication(): void; applicationRequests: { path: string; target: unknown }[] }
    const pending: (() => void)[] = []
    control.applicationRequests = []
    control.releaseApplication = () => pending.splice(0).forEach(resolve => resolve())
    workbench.engineClient = { ...workbench.engineClient,
      turretApplication: async (_fit: unknown, modulePath: string, target: unknown) => {
        control.applicationRequests.push({ path: modulePath, target: structuredClone(target) })
        await new Promise<void>(resolve => pending.push(resolve))
        return { ...fixtures.syntheticTurret, modulePath, target }
      },
      missileApplication: async (_fit: unknown, modulePath: string, target: unknown) => {
        await new Promise<void>(resolve => pending.push(resolve))
        return { ...fixtures.syntheticMissile, source: { ...fixtures.syntheticMissile.source, modulePath }, target }
      },
    }
  }, { syntheticTurret, syntheticMissile })
  const panel = page.locator('#damage-application')
  for (const [name, value] of Object.entries({ signatureRadiusMeters: '10', rangeMeters: '0', angularSpeedRadPerSecond: '0', speedMetersPerSecond: '0' })) {
    await panel.locator(`input[name="${name}"]`).fill(value)
  }
  const before = await snapshot(page)
  const requests = () => page.evaluate(() => (window as unknown as { applicationRequests: unknown[] }).applicationRequests.length)
  const release = () => page.evaluate(() => (window as unknown as { releaseApplication(): void }).releaseApplication())
  const apply = () => panel.getByRole('button', { name: '应用目标条件', exact: true }).click()
  await page.locator('.slot[data-rack="high"][data-index="0"]').click()
  await apply()
  await expect.poll(requests).toBe(1)
  await expect(panel.locator('[data-derived=turret-application]')).toContainText('计算')
  await panel.locator('input[name=rangeMeters]').fill('1')
  await release()
  await expect(panel.locator('[data-application-status]')).toHaveCount(0)
  await expect(panel.locator('[data-derived=turret-application]')).toHaveText('暂不可用')
  expect(await requests()).toBe(1)

  await apply()
  await expect.poll(requests).toBe(2)
  await page.locator('.slot[data-rack="high"][data-index="1"]').click()
  await release()
  await expect(panel.locator('[data-application-status]')).toHaveCount(0)
  expect(await requests()).toBe(2) // An empty selected slot is not an application source.
  await page.locator('.slot[data-rack="high"][data-index="0"]').click()
  await expect.poll(requests).toBe(3)
  await panel.getByRole('button', { name: '清除目标', exact: true }).click()
  await release()
  await expect(panel.locator('[data-application-status]')).toHaveCount(0)

  await apply()
  await expect.poll(requests).toBe(4)
  await page.evaluate(async () => {
    const path = (window as unknown as { derivedStorePath: string }).derivedStorePath, { workbench } = await import(/* @vite-ignore */ path)
    workbench.engineClient = { ...workbench.engineClient, turretApplication: undefined, missileApplication: undefined }
  })
  await release()
  await expect(panel.locator('[data-application-status]')).toHaveCount(0)
  await expect(panel.locator('[data-derived=turret-application]')).toHaveText('暂不可用')
  await expect(page.locator('[data-stat="dps.total"]')).toHaveText('123 HP/s')
  expect(await snapshot(page)).toBe(before)
})

for (const transition of ['fit edit', 'Library reentry', 'fit switch', 'client replacement'] as const) {
  test(`applied target retires with its visible form: ${transition}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Synthetic delayed fit/application lifetime regression only')
    await prepare(page, 'dark')
    await page.evaluate(async fixtures => {
      const path = (window as unknown as { derivedStorePath: string }).derivedStorePath, { workbench } = await import(/* @vite-ignore */ path)
      const control = window as unknown as {
        holdEvaluation: boolean; applicationRequests: unknown[]
        releaseEvaluation(): void; releaseApplication(): void
      }
      const pendingFits: (() => void)[] = [], pendingApplications: (() => void)[] = []
      control.holdEvaluation = false; control.applicationRequests = []
      control.releaseEvaluation = () => pendingFits.splice(0).forEach(resolve => resolve())
      control.releaseApplication = () => pendingApplications.splice(0).forEach(resolve => resolve())
      const base = workbench.engineClient
      workbench.engineClient = { ...base,
        evaluateFit: async (input: FitInput) => {
          if (control.holdEvaluation) await new Promise<void>(resolve => pendingFits.push(resolve))
          return base.evaluateFit(input)
        },
        turretApplication: async (_input: FitInput, modulePath: string, target: { signatureRadiusMeters: number; rangeMeters: number; angularSpeedRadPerSecond: number }) => {
          control.applicationRequests.push({ modulePath, target: structuredClone(target) })
          await new Promise<void>(resolve => pendingApplications.push(resolve))
          return { ...fixtures.syntheticTurret, modulePath, target }
        },
        missileApplication: undefined,
      }
    }, { syntheticTurret })
    const panel = page.locator('#damage-application')
    await expect(panel).toBeVisible()
    const values = { signatureRadiusMeters: '10', rangeMeters: '7', angularSpeedRadPerSecond: '0', speedMetersPerSecond: '0' }
    const fillAndApply = async () => {
      for (const [name, value] of Object.entries(values)) await panel.locator(`input[name="${name}"]`).fill(value)
      await panel.getByRole('button', { name: '应用目标条件', exact: true }).click()
    }
    const requests = () => page.evaluate(() => (window as unknown as { applicationRequests: unknown[] }).applicationRequests)
    const target = () => page.evaluate(async () => {
      const path = (window as unknown as { derivedStorePath: string }).derivedStorePath, { workbench } = await import(/* @vite-ignore */ path)
      return workbench.applicationTarget
    })
    await page.locator('.slot[data-rack="high"][data-index="0"]').click()
    await fillAndApply()
    await expect.poll(async () => (await requests()).length).toBe(1)
    const before = await snapshot(page)
    await page.evaluate(() => { (window as unknown as { holdEvaluation: boolean }).holdEvaluation = true })
    if (transition === 'Library reentry') {
      await page.getByRole('link', { name: '装配库', exact: true }).click()
      await expect(panel).toHaveCount(0)
    } else {
      await page.evaluate(async transition => {
        const path = (window as unknown as { derivedStorePath: string }).derivedStorePath, { workbench } = await import(/* @vite-ignore */ path)
        if (transition === 'fit edit') {
          // The actual commit invalidates fit.evaluate before its delayed replacement resolves.
          const next = workbench.snapshot(); next.fitting.input.modules[0]!.state = 'online'
          workbench.commit(next, { key: 'fitting.rackChanged', params: {} })
        } else if (transition === 'client replacement') workbench.engineClient = { ...workbench.engineClient }
        else {
          const pending = workbench.newPersonal(588, 'SYNTHETIC REPLACEMENT')
          if (workbench.transition) await workbench.resolveTransition('discard')
          await pending
        }
      }, transition)
      await expect(panel).toHaveCount(0)
    }
    // The old pending application cannot publish behind an absent/blank form.
    await expect.poll(target).toBeNull()
    await page.evaluate(() => (window as unknown as { releaseApplication(): void }).releaseApplication())
    await page.evaluate(() => (window as unknown as { releaseEvaluation(): void }).releaseEvaluation())
    if (transition === 'Library reentry') {
      await page.evaluate(() => { location.hash = '#fitting' })
      expect(await snapshot(page)).toBe(before) // View-only conditions are not fit edits or saves.
    }
    await expect(panel).toBeVisible()
    for (const name of Object.keys(values)) await expect(panel.locator(`input[name="${name}"]`)).toHaveValue('')
    await expect(panel.locator('[data-application-status]')).toHaveCount(0)
    await expect(panel.locator('[data-derived=turret-application]')).toHaveText('暂不可用')
    // Supply a selected fitted source even after replacing the entire fit: old conditions stay retired.
    await page.evaluate(async () => {
      const path = (window as unknown as { derivedStorePath: string }).derivedStorePath, { workbench } = await import(/* @vite-ignore */ path)
      ;(window as unknown as { holdEvaluation: boolean }).holdEvaluation = false
      if (!workbench.fitting.input.modules.length) workbench.fitting.input.modules = [{ rack: 'high', index: 0, typeId: 1, state: 'active' }]
      workbench.selectedTarget = { rack: 'high', index: 0 }
    })
    await expect(panel).toBeVisible()
    expect(await requests()).toHaveLength(1)
    await fillAndApply()
    await expect.poll(async () => (await requests()).length).toBe(2)
    expect(await target()).toEqual({ signatureRadiusMeters: 10, rangeMeters: 7, angularSpeedRadPerSecond: 0, speedMetersPerSecond: 0 })
    expect((await requests())[1]).toEqual({ modulePath: 'high:0', target: { signatureRadiusMeters: 10, rangeMeters: 7, angularSpeedRadPerSecond: 0 } })
    await page.evaluate(() => (window as unknown as { releaseApplication(): void }).releaseApplication())
    await expect(panel.locator('[data-application-status=turret]')).toContainText('notAdmitted')
  })
}
