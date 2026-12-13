import { expect, test, type Page } from '@playwright/test'
import type { FitInput, FitResult } from '../../src/lib/engine/types'

// Synthetic presentation cases only. These are retained inputs, not legal-fit verdicts.
type Control = { calls: number; pending: ((value: FitResult) => void)[] }

async function setup(page: Page, high: number) {
  await page.goto('/#library')
  await page.locator('.library-row').click()
  await page.evaluate(async high => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const control = window as unknown as Control
    control.calls = 0
    const available = <T,>(value: T) => ({ status: 'available', value })
    const info = (name: string, unitId: number, en: string) => ({
      name, unitId, displayName: { en: name }, unit: { displayName: { en } },
    })
    workbench.catalogClient = {
      source: 'engine',
      search: async () => ({ items: [], source: 'engine' }),
      layout: async () => available({ source: 'engine', racks: { high, med: 1, low: 0, rig: 1, sub: null },
        hardpoints: { turret: 2, launcher: null } }),
      type: async (typeId: number) => available({ typeId, name: 'Synthetic', englishName: 'Synthetic',
        path: [], groupId: 1, attributes: { 50: 999 }, attributeInfo: {
          50: info('cpu', 106, 'tf'), 30: info('power', 107, 'MW'), 73: info('duration', 101, 'ms'),
          54: info('maxRange', 1, 'm'), 158: info('falloff', 1, 'm'),
          1153: { name: 'upgradeCost', displayName: { en: 'Calibration' }, unitId: null, unit: null },
          1547: { name: 'rigSize', displayName: { en: 'Size' }, unitId: null, unit: null },
        } }),
      charges: async () => available([]), states: async () => available(['online', 'offline']),
      requirements: async () => available([]),
    }
    workbench.fitting.input.modules = [
      { rack: 'high', index: 0, typeId: 42, state: 'online', chargeTypeId: 99 },
      { rack: 'high', index: 1, typeId: 42, state: 'offline' },
      { rack: 'med', index: 0, typeId: 43, state: 'online' },
      { rack: 'low', index: 0, typeId: 44, state: 'online' },
      { rack: 'sub', index: 0, typeId: 45, state: 'online' },
      { rack: 'rig', index: 0, typeId: 46, state: 'online' },
    ]
    workbench.engineClient = { evaluateFit: async () => {
      control.calls++
      return { items: { 'high:0': { 50: 1234.5, 30: 0, 73: 2000, 54: 600, 158: 10 },
        'high:0/charge': { 50: 777 }, 'high:1': { 50: 8 }, 'med:0': { 30: 1 },
        'rig:0': { 50: 50, 1153: 30, 1547: 1 } },
        stats: { 'dps.total': 321, 'calibration.used': 125, 'calibration.total': 100 },
        issues: [{ severity: 'error', code: 'SYNTHETIC', path: 'low:0', message: 'Retained input' }] }
    } }
  }, high)
  await expect(page.locator('[data-rack="high"][data-index="0"] [data-metric="power"] b')).toHaveText('0')
}

const snapshot = (page: Page) => page.evaluate(async () => {
  const path = '/src/lib/workbench/store.svelte.ts'
  const { workbench } = await import(/* @vite-ignore */ path)
  return JSON.stringify({ fitting: workbench.fitting, past: workbench.past, future: workbench.future,
    revision: workbench.revision, dirty: workbench.dirty, selected: workbench.selectedTarget,
    calls: (window as unknown as Control).calls })
})

test('one high slot retains both high paths; zero and undeclared are different', async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'Synthetic slot readout')
  await setup(page, 1)
  const heading = (rack: string) => page.locator('[data-rack-heading="' + rack + '"] .slot-limits > span:last-child')
  await expect(heading('high')).toHaveText('2 / 1')
  await expect(heading('high').locator('b')).toHaveClass(/limit-over/)
  await expect(heading('med').locator('b')).toHaveClass(/limit-full/)
  await expect(heading('low')).toHaveText('1 / 0')
  await expect(heading('low').locator('b')).toHaveClass(/limit-over/)
  await expect(heading('sub')).toHaveText('1 / —')
  await expect(heading('sub').locator('[class*="limit-"]')).toHaveCount(0)
  await expect(page.locator('.fitted-identities [data-fitted-type-id="42"] [data-metric="cpu"] b')).toHaveText('8')
  await expect(page.locator('[data-rack-heading="rig"] .slot-limits > span:first-child .limit-over')).toHaveText('125')
  const rig = page.locator('[data-rack="rig"]')
  await expect(rig.locator('.slot-resources, .slot-metrics')).toHaveCount(0)
  await expect(rig.locator('.rig-details b')).toHaveText(['30', '1'])
  const points = page.locator('.hardpoint')
  await expect(points).toHaveText(['— / 2', '— / —'])
  const before = await snapshot(page)
  await points.first().focus()
  await expect(points.first()).toHaveAccessibleName(/— \/ 2/)
  await points.first().press('Tab')
  await expect(points.last()).toBeFocused()
  expect(await snapshot(page)).toBe(before)

  // The same retained high:1 becomes visible in place when the declaration changes.
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const catalog = workbench.catalogClient
    workbench.catalogClient = { ...catalog, layout: async (id: number) => {
      const layout = await catalog.layout(id)
      layout.value.racks.high = 2
      return layout
    } }
  })
  await expect(heading('high').locator('b')).toHaveClass(/limit-full/)
  await expect(page.locator('.fitted-identities [data-fitted-type-id="42"]')).toHaveCount(0)
  await expect(page.locator('[data-rack="high"][data-index="1"] [data-metric="cpu"] b')).toHaveText('8')
  expect(await snapshot(page)).toBe(before)
})

for (const theme of ['dark', 'light']) test('slot values, units and compact layout: ' + theme, async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'Synthetic slot readout')
  await page.addInitScript(theme => localStorage.setItem('fitlab.theme', theme), theme)
  await setup(page, 3)
  const module = page.locator('[data-rack="high"][data-index="0"] .module')
  await expect(page.locator('[data-rack-heading="high"] .limit-free')).toHaveText('2')
  await expect(module.locator('.slot-resources .slot-metric-unit')).toHaveText(['tf', 'MW'])
  await expect(module.locator('.slot-metrics .slot-metric-unit')).toHaveText(['ms', 'm', 'm'])
  await expect(module.locator('.slot-metrics b')).toHaveText(['2,000', '600', '10'])
  await expect(page.locator('[data-rack="high"][data-index="1"] [data-metric="cpu"] b')).toHaveText('8')
  const before = await snapshot(page)
  for (const locale of ['zh-CN', 'zh-TW', 'en', 'de', 'fr', 'ja', 'ru']) {
    await page.evaluate(async locale => {
      const path = '/src/lib/settings/language.svelte.ts'
      ;(await import(/* @vite-ignore */ path)).language.set(locale)
    }, locale)
    await expect(module.locator('[data-metric="cpu"] b')).toHaveText(new Intl.NumberFormat(locale).format(1234.5))
    await expect(module.locator('.slot-metric')).toHaveCount(5)
    await expect(module.locator('.slot-metrics')).toHaveCSS('row-gap', '8px')
    await expect(module.locator('.slot-metric-unit').first()).toHaveCSS('font-size', '9px')
  }
  for (const width of [370, 180]) {
    const name = module.locator('.name')
    await name.evaluate((node, width) => { node.style.flex = '0 0 ' + width + 'px' }, width)
    const grid = module.locator('.slot-metrics')
    expect(await grid.evaluate(node => getComputedStyle(node).gridTemplateColumns.split(' ').length)).toBe(width === 370 ? 2 : 1)
    expect(await name.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
  }
  expect(await snapshot(page)).toBe(before)
})

test('pending, replacement, removal and navigation retire metric owners', async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'Synthetic slot ownership')
  await setup(page, 2)
  const module = page.locator('[data-rack="high"][data-index="0"] .module')
  const cpu = module.locator('[data-metric="cpu"] b')
  await expect(module.locator('.slot-metric-unit').first()).toHaveText('tf')
  const regular = page.locator('[data-rack="high"][data-index="1"] .module')
  const regularHeight = await regular.evaluate(node => node.offsetHeight)
  const resources = module.locator('.slot-resources')
  const singleLine = await resources.evaluate(node => node.offsetHeight)
  await module.locator('.name').evaluate(node => { node.style.flex = '0 0 96px' })
  await cpu.scrollIntoViewIfNeeded()
  const wrapped = await resources.evaluate(node => node.offsetHeight)
  expect(wrapped).toBeGreaterThan(singleLine)
  const height = await module.evaluate(node => node.offsetHeight)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const control = window as unknown as Control
    control.pending = []
    workbench.engineClient = { evaluateFit: (_input: FitInput) =>
      new Promise<FitResult>(resolve => control.pending.push(resolve)) }
  })
  const count = () => page.evaluate(() => (window as unknown as Control).pending.length)
  await expect.poll(count).toBe(1)
  await expect(cpu).toHaveCount(0)
  await expect(module.locator('.metric-layout-placeholder').first()).toHaveAttribute('aria-hidden', 'true')
  expect(await resources.evaluate(node => node.offsetHeight)).toBe(wrapped)
  expect(await module.evaluate(node => node.offsetHeight)).toBe(height)
  expect(await regular.evaluate(node => node.offsetHeight)).toBe(regularHeight)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    workbench.fitting.input.modules[0].typeId = 52
  })
  await expect.poll(count).toBe(2)
  await expect(module.locator('.metric-layout-placeholder')).toHaveCount(0)
  await page.evaluate(() => {
    const pending = (window as unknown as Control).pending
    pending[1]!({ items: { 'high:0': { 50: 0, 30: NaN, 54: Infinity } }, stats: { 'calibration.used': 0 },
      unsupported: ['calibration.used'], issues: [] })
    pending[0]!({ items: { 'high:0': { 50: 888 } }, stats: {}, issues: [] })
  })
  await expect(cpu).toHaveText('0')
  await expect(module.locator('.slot-metric')).toHaveCount(1)
  await expect(page.locator('[data-rack-heading="rig"] .slot-limits > span:first-child')).toContainText('— / —')
  await page.evaluate(() => { location.hash = '#library' })
  await expect(module).toHaveCount(0)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    workbench.fitting.input.modules.shift()
    workbench.fitting.input.hullTypeId = 626
  })
  await expect.poll(count).toBe(3)
  await page.evaluate(() => {
    ;(window as unknown as Control).pending[2]!({ items: { 'high:1': { 50: 7 } }, stats: {}, issues: [] })
    location.hash = '#fitting'
  })
  await expect(module.locator('.empty-symbol')).toBeVisible()
  await expect(cpu).toHaveCount(0)
  const remaining = page.locator('[data-rack="high"][data-index="1"]')
  await expect(remaining.locator('[data-metric="cpu"] b')).toHaveText('7')
  expect(await count()).toBe(3)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    workbench.engineClient = { evaluateFit: async () => { throw new Error('Synthetic failure') } }
  })
  await expect(remaining.locator('.metric-layout-placeholder')).toHaveCount(1)
  await expect(remaining.locator('.slot-metric b')).toHaveCount(0)
  await expect(remaining.locator('.slot-metric[title]')).toHaveCount(0)
  await expect(remaining.locator('.slot-metric')).toBeHidden()
})
