import { expect, test } from '@playwright/test'

test('workbench evaluates without Inspector mounted and rejects stale results across navigation', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'new', 'Workbench computation ownership is a new-UI regression, not reference capture')
  await page.goto('/#library')
  await expect(page.locator('.inspector')).toHaveCount(0)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const control = window as unknown as {
      computeInputs: import('../../src/lib/engine/types').FitInput[]
      releaseCompute: (() => void)[]
    }
    control.computeInputs = []; control.releaseCompute = []
    workbench.engineClient = { evaluateFit: async (input: import('../../src/lib/engine/types').FitInput) => {
      control.computeInputs.push(input)
      return new Promise(resolve => control.releaseCompute.push(() => resolve({ items: {},
        dataBuild: input.modules.length ? 222 : 111,
        stats: { 'dps.total': input.modules.length ? 222 : 111,
          'calibration.used': input.modules.length ? 2 : 1, 'calibration.total': 1 },
        issues: [{ severity: 'warning', code: 'SYNTHETIC', path: 'high:0', message: 'owned result' }] })))
    } }
  })
  // The app owns scheduling even while neither fitting view is mounted.
  await expect.poll(() => page.evaluate(() => (window as unknown as { computeInputs: unknown[] }).computeInputs.length)).toBe(1)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    workbench.fitting.input.modules = [{ rack: 'high', index: 0, typeId: 42, state: 'online' }]
  })
  await expect.poll(() => page.evaluate(() => (window as unknown as { computeInputs: unknown[] }).computeInputs.length)).toBe(2)
  await page.evaluate(() => (window as unknown as { releaseCompute: (() => void)[] }).releaseCompute[1]!())
  await expect.poll(() => page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    return (await import(/* @vite-ignore */ path)).workbench.evaluation?.stats['dps.total']
  })).toBe(222)
  await page.evaluate(() => (window as unknown as { releaseCompute: (() => void)[] }).releaseCompute[0]!())
  await page.evaluate(() => { location.hash = '#fitting' })
  await expect(page.locator('[data-stat="dps.total"]')).toHaveText('222 HP/s')
  const source = page.locator('footer.status .source')
  await expect(source).toContainText('222')
  await expect(source).not.toContainText('111')
  await expect(page.locator('.resource.over #resource-calibration')).toBeVisible()
  await expect(page.locator('.fitting')).toContainText('owned result')
  await page.evaluate(() => { location.hash = '#library' })
  await expect(page.locator('.inspector')).toHaveCount(0)
  await page.evaluate(() => { location.hash = '#fitting' })
  await expect(page.locator('[data-stat="dps.total"]')).toHaveText('222 HP/s')
  await expect(source).toContainText('222')
  await expect(page.locator('.resource.over #resource-calibration')).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { computeInputs: unknown[] }).computeInputs.length)).toBe(2)
})
