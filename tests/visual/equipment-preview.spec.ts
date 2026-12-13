import { expect, test, type Page } from '@playwright/test'
import type { FitInput } from '../../src/lib/engine/types'
import { mkdir, writeFile } from 'node:fs/promises'

// Synthetic transport/catalog only: these regressions are not live Host evidence.
async function setup(page: Page) {
  await page.goto('/#library')
  await page.locator('.library-row').click()
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const control = window as unknown as { previewCalls: FitInput[] }
    control.previewCalls = []
    const item = { typeId: 42, name: '合成预览装备', englishName: 'Synthetic Preview Module', groupId: 0, path: ['合成预览'] }
    const available = <T,>(value: T) => ({ status: 'available' as const, value })
    workbench.catalogClient = {
      search: async () => ({ source: 'engine', items: [item] }),
      type: async (id: number) => available({ ...item, typeId: id }),
      rack: async () => available('high'), states: async () => available(['online']),
      charges: async () => available([99]), requirements: async () => available([]),
      layout: async () => available({ source: 'engine', racks: { high: 2, med: 0, low: 0, rig: 1, sub: 0 } }),
    }
    workbench.engineClient = { evaluateFit: async (input: FitInput) => {
      control.previewCalls.push(structuredClone(input))
      return { items: {}, stats: { 'dps.total': input.modules.length ? 222 : 111, 'hp.shield': 0,
        'calibration.used': input.modules.length ? 40 : 0, 'calibration.total': 100 }, issues: [] }
    } }
  })
  await page.locator('#search').fill('合成预览')
  await expect(page.locator('#tree [data-id="42"]')).toBeVisible()
  await expect(page.locator('[data-stat="dps.total"]')).toHaveText('111 HP/s')
}

async function draft(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    return JSON.stringify({ input: workbench.input, past: workbench.past, future: workbench.future,
      revision: workbench.revision, dirty: workbench.dirty, request: workbench.equipmentRequest,
      storage: { ...localStorage } })
  })
}

test('hover patches the owned slot and rack, Escape restores the same controls', async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'Synthetic slot preview')
  await setup(page)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    workbench.fitting.input.modules = [{ rack: 'high', index: 0, typeId: 42, state: 'online' }]
    workbench.engineClient = { evaluateFit: async (input: FitInput) => ({
      items: input.modules.length === 2 ? { 'high:0': { 50: 12 }, 'high:1': { 50: 9 } } : { 'high:0': { 50: 0 } },
      stats: { 'dps.total': 111, 'calibration.used': 40, 'calibration.total': input.modules.length === 2 ? 120 : 100 }, issues: [],
    }) }
  })
  const calibration = page.locator('[data-rack-heading="rig"] .slot-limits > span:first-child')
  await expect(calibration).toContainText('40 / 100')
  const first = page.locator('[data-rack="high"][data-index="0"] .module')
  const cpu = first.locator('[data-metric="cpu"] b')
  const candidate = page.locator('[data-rack="high"][data-index="1"] [data-metric="cpu"] b')
  const rack = page.locator('[data-rack-heading="high"] .slot-limits > span:last-child')
  await expect(cpu).toHaveText('0')
  const original = await cpu.elementHandle()
  const before = await draft(page)
  await page.locator('#tree [data-id="42"]').hover()
  await expect(cpu).toHaveText('0 → 12')
  await expect(candidate).toHaveText('— → 9')
  await expect(rack).toHaveText('1 → 2 / 2')
  await expect(calibration).toContainText('40 / 100 → 40 / 120')
  await expect(rack.locator('b')).toHaveClass(/limit-full/)
  await expect(first.locator('.preview-changed')).toHaveCount(1)
  expect(await draft(page)).toBe(before)
  await page.keyboard.press('Escape')
  await expect(cpu).toHaveText('0')
  expect(await cpu.evaluate((node, old) => node === old, original)).toBe(true)
  await expect(candidate).toHaveCount(0)
  await expect(rack).toHaveText('1 / 2')
  await expect(calibration).toContainText('40 / 100')
  await expect(calibration.locator('.preview-old')).toHaveCount(0)
  expect(await draft(page)).toBe(before)
})

test('quiet equipment preview: hover/focus displays detached values and restores without edits', async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'New GUI behavior regression only')
  await setup(page)
  const item = page.locator('#tree [data-id="42"]'), output = page.locator('[data-stat="dps.total"]')
  const before = await draft(page)
  // Keep the original output/scenario nodes, handlers and scrollable container.
  await output.evaluate(el => { (window as unknown as { previewOutput: Element }).previewOutput = el })
  await item.hover()
  await expect(output).toContainText('111 HP/s → 222 HP/s')
  // Old app.js:798 shows only the old used amount before the complete new meter.
  await expect(page.locator('[data-stat="calibration.used"]')).toContainText('0 → 40 / 100')
  await expect(page.locator('[data-stat="hp.shield"]')).toHaveText('0')
  await expect(page.locator('.fit-install-preview')).toBeVisible()
  await expect(page.locator('.fit-install-preview b')).toContainText('高槽 1 · 空槽 → 合成预览装备')
  expect(await draft(page)).toBe(before)
  await page.locator('#search').hover()
  await expect(output).toHaveText('111 HP/s')
  await expect(page.locator('[data-stat="calibration.used"]')).toHaveAttribute('data-value', '0')
  await expect(page.locator('.fit-install-preview')).toHaveCount(0)
  await item.focus()
  await expect(output).toContainText('111 HP/s → 222 HP/s')
  await page.locator('#search').focus()
  await expect(output).toHaveText('111 HP/s')
  expect(await output.evaluate(el => el === (window as unknown as { previewOutput: Element }).previewOutput)).toBe(true)
  expect(await draft(page)).toBe(before)
  await expect(page.locator('#undo')).toBeDisabled()
})

test('quiet equipment preview: drag target restores on leave and only drop commits an undoable installation', async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'New GUI behavior regression only')
  await setup(page)
  const item = page.locator('#tree [data-id="42"]'), slot = page.locator('.slot[data-rack="high"][data-index="1"]')
  const output = page.locator('[data-stat="dps.total"]'), before = await draft(page)
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer())
  await item.dispatchEvent('dragstart', { dataTransfer })
  await slot.dispatchEvent('dragover', { dataTransfer })
  await expect(output).toContainText('111 HP/s → 222 HP/s')
  await expect(slot).toHaveClass(/preview-target/)
  expect(await draft(page)).toBe(before)
  await page.locator('#search').dispatchEvent('dragover', { dataTransfer })
  await expect(output).toHaveText('111 HP/s')
  await slot.dispatchEvent('dragover', { dataTransfer })
  await expect(output).toContainText('111 HP/s → 222 HP/s')
  await slot.dispatchEvent('drop', { dataTransfer })
  await expect(output).toHaveText('222 HP/s')
  await expect(page.locator('.fit-install-preview')).toHaveCount(0)
  await expect(slot.locator('.module')).toHaveAttribute('data-fitted-type-id', '42')
  const committed = JSON.parse(await draft(page))
  expect(committed.input.modules).toEqual([{ rack: 'high', index: 1, typeId: 42, state: 'online' }])
  expect(committed.past).toHaveLength(1)
  expect(await page.evaluate(() => (window as unknown as { previewCalls: FitInput[] }).previewCalls.find(input => input.modules.length > 0))).toEqual(committed.input)
  await page.locator('#undo').click()
  await expect(output).toHaveText('111 HP/s')
  expect(JSON.parse(await draft(page)).input).toEqual(JSON.parse(before).input)
  await mkdir(info.outputDir, { recursive: true })
  await writeFile(info.outputPath('synthetic-preview-drop-causality.json'), JSON.stringify({ before: JSON.parse(before), committed, undone: JSON.parse(await draft(page)) }, null, 2))
})

test('quiet equipment preview: Escape, window blur and route exit suppress a late reply', async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'New GUI behavior regression only')
  await setup(page)
  const item = page.locator('#tree [data-id="42"]'), output = page.locator('[data-stat="dps.total"]')
  const before = await draft(page)
  for (const event of ['escape', 'blur']) {
    await item.focus()
    await expect(output).toContainText('111 HP/s → 222 HP/s')
    if (event === 'escape') await page.keyboard.press('Escape')
    else await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await expect(output).toHaveText('111 HP/s')
    await expect(page.locator('.fit-install-preview')).toHaveCount(0)
    await page.locator('#search').focus()
    expect(await draft(page)).toBe(before)
  }
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    workbench.engineClient = { evaluateFit: async (input: FitInput) => input.modules.length ? new Promise(resolve => {
      ;(window as unknown as { releasePreview: () => void }).releasePreview = () => resolve({ items: {}, stats: { 'dps.total': 999 }, issues: [] })
    }) : { items: {}, stats: { 'dps.total': 111 }, issues: [] } }
  })
  await item.hover()
  await expect.poll(() => page.evaluate(() => typeof (window as unknown as { releasePreview?: () => void }).releasePreview)).toBe('function')
  await page.locator('#fit-library').click()
  await expect(page.locator('#editor-page')).toHaveCount(0)
  await page.evaluate(() => (window as unknown as { releasePreview: () => void }).releasePreview())
  await page.evaluate(() => { location.hash = '#fitting' })
  await expect(output).toHaveText('111 HP/s')
  await expect(page.locator('.fit-install-preview')).toHaveCount(0)
  expect(await draft(page)).toBe(before)
})

test('quiet equipment preview: failed and unsupported candidates never invent values or mutate the fit', async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'New GUI behavior regression only')
  await setup(page)
  const item = page.locator('#tree [data-id="42"]'), output = page.locator('[data-stat="dps.total"]')
  const before = await draft(page)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    workbench.engineClient = { evaluateFit: async (input: FitInput) => {
      if (input.modules.length) throw new Error('private synthetic transport text')
      return { items: {}, stats: { 'dps.total': 111 }, issues: [] }
    } }
  })
  await item.hover()
  await expect(page.locator('.fit-install-preview')).toContainText('预览不可用')
  await expect(output).toHaveText('111 HP/s')
  expect(await draft(page)).toBe(before)
  await page.locator('#search').hover()
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    workbench.engineClient = { evaluateFit: async (input: FitInput) => ({ items: {},
      stats: input.modules.length ? { 'dps.total': 0, 'hp.shield': 999 } : { 'dps.total': 111 },
      unsupported: ['hp.shield'], issues: [] }) }
  })
  await item.hover()
  await expect(output).toContainText('111 HP/s → 0 HP/s')
  await expect(page.locator('[data-stat="hp.shield"]')).toHaveText('暂不可用')
  await expect(page.locator('[data-stat="lock.range"]')).toHaveText('暂不可用')
  await page.locator('#search').hover()
  await expect(output).toHaveText('111 HP/s')
  expect(await draft(page)).toBe(before)
})
