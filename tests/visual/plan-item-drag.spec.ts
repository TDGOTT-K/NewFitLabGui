import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { fixtureElectron as _electron } from '../helpers/fixture-electron'
import { t } from '../../src/lib/i18n/keyed/messages'
import { LOADOUT_KEY } from '../../src/lib/loadouts/model'
import { PLAN_LAYOUT_KEY } from '../../src/lib/loadouts/layout'
import { cleanupActiveOwnedElectron, runOwnedElectron } from '../helpers/owned-electron'

test.afterEach(cleanupActiveOwnedElectron)

const saved = { version: 1, revision: 4, plans: [
  { id: 'alpha', name: 'Synthetic Alpha', items: [],
    pilot: { name: 'Captured pilot', profile: { defaultLevel: 5, levels: { 3300: 0 } } } },
  { id: 'beta', name: 'Synthetic Beta', items: [] },
] }

async function openEditor(page: Page, owner: 'fitting' | 'characters', theme = 'dark', library = true, baseURL?: string) {
  await page.addInitScript(({ key, value, theme }) => {
    localStorage.setItem(key, JSON.stringify(value))
    localStorage.setItem('fitlab-language', 'en')
    localStorage.setItem('fitlab.theme', theme)
  }, { key: LOADOUT_KEY, value: library ? saved : { ...saved, plans: [] }, theme })
  await page.goto(baseURL ? new URL('/#library', baseURL).href : '/#library')
  if (baseURL) await page.reload()
  await page.locator('.library-row').first().click()
  await page.evaluate(async includeAppliedPlan => {
    const store = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ store)
    if (includeAppliedPlan) {
      workbench.fitting.appliedPlan = { plan: { id: 'applied', name: 'Applied snapshot', items: [] }, customized: false }
    }
    const gate = { mode: '', started: false, release: () => {} }
    Object.assign(window, { dropGate: gate })
    workbench.catalogClient = {
      ...workbench.catalogClient,
      search: async () => ({ source: 'engine', items: [19540, 19551, 9950, 999999].map(typeId => ({
        typeId, englishName: 'Synthetic catalog ' + typeId, name: 'Synthetic', groupId: 1, path: ['Category 20'],
      })) }),
      loadout: async (typeId: number) => {
        const value = { kind: typeId === 9950 ? 'booster' : 'implant', slot: 1 }
        if (typeId === 999999 || gate.mode === 'unavailable') return { status: 'unavailable', reason: 'synthetic' }
        if (gate.mode === 'wrong-slot') return { status: 'available', value: { ...value, slot: 2 } }
        if (gate.mode === 'wrong-kind') return { status: 'available', value: { ...value, kind: 'booster' } }
        if (gate.mode === 'wait') {
          gate.started = true
          await new Promise<void>(resolve => { gate.release = resolve })
        }
        return { status: 'available', value }
      },
    }
  }, !baseURL)
  if (owner === 'characters') {
    await page.locator('header a[href="#characters"]').click()
    await page.locator('#plans-tab').click()
  } else {
    await page.locator('#implant-config').click()
    await page.locator('#plan-picker .loadout-manage').click()
  }
  const root = page.locator(owner === 'characters' ? '#plans-panel' : '.loadout-dialog')
  await expect(browserItem(root, 19540)).toBeVisible()
  await page.evaluate(async owner => {
    const path = '/src/lib/loadouts/draft.svelte.ts'
    const { loadoutDrafts } = await import(/* @vite-ignore */ path)
    const other = loadoutDrafts[owner === 'characters' ? 'fitting' : 'characters']
    other.plan = { id: 'independent', name: 'Independent draft', items: [],
      pilot: { name: 'Different pilot', profile: { defaultLevel: 0, levels: { 3301: 1 } } } }
  }, owner)
  return root
}

const browserItem = (root: Locator, id: number) => root.locator(`.plan-browser [data-type-id="${id}"]`)
const slot = (root: Locator, kind: string, index: number) => root.locator(`[data-plan-item-slot="${kind}:${index}"]`)
const installed = (root: Locator, id: number) => root.locator(`[data-installed-type="${id}"]`)
const libraryRow = (root: Locator, id: string) => root.locator(`[data-plan-id="${id}"]`)

async function records(page: Page) {
  return page.evaluate(async ({ loadouts, layout }) => {
    const store = '/src/lib/workbench/store.svelte.ts', drafts = '/src/lib/loadouts/draft.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ store), { loadoutDrafts } = await import(/* @vite-ignore */ drafts)
    const snapshot = (owner: 'characters' | 'fitting') => {
      const draft = loadoutDrafts[owner]
      return { plan: draft.plan, dirty: draft.dirty, revision: draft.baseRevision, baseline: draft.baseline,
        version: draft.sourceVersion }
    }
    return JSON.parse(JSON.stringify({
      library: localStorage.getItem(loadouts), layout: localStorage.getItem(layout),
      fitting: snapshot('fitting'), characters: snapshot('characters'),
      fit: workbench.snapshot(), past: workbench.past, future: workbench.future,
    }))
  }, { loadouts: LOADOUT_KEY, layout: PLAN_LAYOUT_KEY })
}

async function aim(page: Page, target: Locator, ratio = .5) {
  const box = (await target.boundingBox())!
  const x = box.x + box.width / 2, y = box.y + box.height * ratio
  await page.mouse.move(x, y, { steps: 6 })
  await page.mouse.move(x + 1, y)
}

async function nativeDrop(page: Page, from: Locator, target: Locator, check?: () => Promise<void>) {
  await target.scrollIntoViewIfNeeded()
  await from.scrollIntoViewIfNeeded()
  await aim(page, from)
  await page.mouse.down()
  try {
    await aim(page, target)
    if (check) await check()
  } finally {
    await page.mouse.up()
  }
}

for (const [owner, theme] of [['fitting', 'dark'], ['characters', 'light']] as const) {
  test(`copy-drag installs only in the current plan draft ${owner}/${theme}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const root = await openEditor(page, owner, theme)
    const item = browserItem(root, 19540)
    const before = await records(page)
    await expect(item).toHaveAttribute('draggable', 'true')
    await expect(item).toHaveCSS('cursor', 'grab')
    await expect(browserItem(root, 999999)).toHaveCount(0)

    for (const [kind, index] of [['implant', 2], ['booster', 1]] as const) {
      await nativeDrop(page, item, slot(root, kind, index), async () => {
        await expect(root.locator('.drop-compatible')).toHaveCount(1)
        await expect(slot(root, 'implant', 1)).toHaveClass(/drop-compatible/)
        await expect(slot(root, kind, index)).not.toHaveClass(/drop-compatible/)
      })
      await expect(root.locator('.drop-compatible')).toHaveCount(0)
      expect(await records(page)).toEqual(before)
    }

    const target = slot(root, 'implant', 1)
    const normal = await target.evaluate(node => getComputedStyle(node).backgroundColor)
    await nativeDrop(page, item, target, async () => {
      await expect(target).toHaveClass(/drop-compatible/)
      const [accentBorder, mixedBackground, background] = await target.evaluate(node => {
        const ambient = getComputedStyle(node)
        const probe = document.createElement('span')
        probe.style.cssText = 'color:var(--accent);background:color-mix(in srgb,var(--accent) 14%,var(--bg))'
        node.append(probe)
        const expected = getComputedStyle(probe)
        const value = [ambient.borderTopColor === expected.color, ambient.backgroundColor === expected.backgroundColor,
          ambient.backgroundColor]
        probe.remove()
        return value
      })
      expect(accentBorder).toBe(true)
      expect(mixedBackground).toBe(true)
      expect(background).not.toBe(normal)
    })
    await expect(installed(root, 19540)).toBeVisible()
    await expect(root.locator('.drop-compatible')).toHaveCount(0)
    const after = await records(page)
    expect(after).toEqual({ ...before, [owner]: { ...before[owner], dirty: true,
      plan: { ...before[owner].plan, items: [{ kind: 'implant', slot: 1, typeId: 19540 }] } } })

    await nativeDrop(page, item, installed(root, 19540))
    await expect(root.locator('.drop-compatible')).toHaveCount(0)
    expect(await records(page)).toEqual(after)
    await nativeDrop(page, browserItem(root, 19551), installed(root, 19540))
    await expect(installed(root, 19551)).toBeVisible()
    await expect(installed(root, 19540)).toHaveCount(0)

    await root.locator('.plan-browser-tabs button').nth(1).click()
    const booster = browserItem(root, 9950)
    await expect(booster).toBeVisible()
    await nativeDrop(page, booster, root.locator('.plan-editor .boundary'))
    await expect(installed(root, 9950)).toBeVisible()
    await expect(libraryRow(root, 'alpha')).toHaveAttribute('aria-pressed', 'true')
    expect(await records(page)).toEqual({ ...before, [owner]: { ...before[owner], dirty: true,
      plan: { ...before[owner].plan, items: [{ kind: 'implant', slot: 1, typeId: 19551 },
        { kind: 'booster', slot: 1, typeId: 9950 }] } } })
  })
}

test('click, Enter and content drop into an empty editor create only an unsaved draft', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  const root = await openEditor(page, 'fitting', 'light', false)
  const before = await records(page)
  expect(before.fitting.plan).toBeNull()
  await nativeDrop(page, browserItem(root, 19540), root.locator('.plan-create-slot'))
  await expect(installed(root, 19540)).toBeVisible()
  await expect(root.locator('.plan-name-input')).toHaveCount(0)
  await browserItem(root, 19551).click()
  await expect(installed(root, 19551)).toBeVisible()
  await root.locator('.plan-browser-tabs button').nth(1).click()
  await browserItem(root, 9950).press('Enter')
  await expect(installed(root, 9950)).toBeVisible()
  const after = await records(page)
  expect(after).toEqual({ ...before, fitting: { ...before.fitting, dirty: true, revision: 4,
    plan: { id: expect.any(String), name: t('en', 'loadouts.new'), items: [
      { kind: 'implant', slot: 1, typeId: 19551 }, { kind: 'booster', slot: 1, typeId: 9950 },
    ] } } })
})

test('drop rejects external data, canceled drags, metadata changes and stale owners', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  const root = await openEditor(page, 'fitting')
  const item = browserItem(root, 19540), target = slot(root, 'implant', 1)
  const before = await records(page)
  const transfer = () => page.evaluateHandle(() => new DataTransfer())
  const external = await page.evaluateHandle(() => {
    const payload = new DataTransfer()
    payload.setData('text/plain', '19540')
    payload.setData('application/x-newfitlab-plan-item', 'external')
    return payload
  })
  await target.dispatchEvent('drop', { dataTransfer: external })
  expect(await records(page)).toEqual(before)

  const canceled = await transfer()
  await item.dispatchEvent('dragstart', { dataTransfer: canceled })
  await expect(target).toHaveClass(/drop-compatible/)
  await target.dispatchEvent('drop', { dataTransfer: external })
  await expect(root.locator('.drop-compatible')).toHaveCount(0)
  await item.dispatchEvent('dragstart', { dataTransfer: canceled })
  await expect(target).toHaveClass(/drop-compatible/)
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
  await target.dispatchEvent('drop', { dataTransfer: canceled })
  await expect(root.locator('.drop-compatible')).toHaveCount(0)
  expect(await records(page)).toEqual(before)

  const superseded = await transfer()
  await item.dispatchEvent('dragstart', { dataTransfer: superseded })
  await expect(target).toHaveClass(/drop-compatible/)
  await root.locator('.plan-item-search').fill('new query')
  await expect(root.locator('.drop-compatible')).toHaveCount(0)
  await expect(item).toBeVisible()
  await target.dispatchEvent('drop', { dataTransfer: superseded })
  expect(await records(page)).toEqual(before)

  const setMode = (mode: string) => page.evaluate(mode => {
    (window as unknown as { dropGate: { mode: string } }).dropGate.mode = mode
  }, mode)
  for (const wrong of ['wrong-slot', 'wrong-kind', 'unavailable']) {
    const dataTransfer = await transfer()
    await item.dispatchEvent('dragstart', { dataTransfer })
    await expect(target).toHaveClass(/drop-compatible/)
    await setMode(wrong)
    await target.dispatchEvent('drop', { dataTransfer })
    await expect(root.locator('.plan-action-status')).toHaveText(t('en', 'loadouts.invalid'))
    await expect(root.locator('.drop-compatible')).toHaveCount(0)
    expect(await records(page)).toEqual(before)
  }
  await setMode('wait')
  const pending = await transfer()
  await item.dispatchEvent('dragstart', { dataTransfer: pending })
  await target.dispatchEvent('drop', { dataTransfer: pending })
  await expect.poll(() => page.evaluate(() => (window as unknown as { dropGate: { started: boolean } }).dropGate.started)).toBe(true)
  await page.evaluate(async () => {
    const path = '/src/lib/loadouts/draft.svelte.ts'
    const { loadoutDrafts } = await import(/* @vite-ignore */ path)
    loadoutDrafts.fitting.plan.name = 'Newer draft'
    ;(window as unknown as { dropGate: { release(): void } }).dropGate.release()
  })
  await expect(item).toBeEnabled()
  const after = await records(page)
  expect(after).toEqual({ ...before, fitting: { ...before.fitting, dirty: true,
    plan: { ...before.fitting.plan, name: 'Newer draft' } } })
})

test('item copy-drag and held library move keep separate payloads and writes', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  const root = await openEditor(page, 'fitting')
  const item = browserItem(root, 19540), alpha = libraryRow(root, 'alpha'), beta = libraryRow(root, 'beta')
  const before = await records(page)
  await nativeDrop(page, item, alpha)
  await expect(root.locator('[data-plan-drop-intent]')).toHaveCount(0)
  expect(await records(page)).toEqual(before)

  async function holdLibraryRow() {
    await aim(page, beta)
    await page.mouse.down()
    await expect(root.locator('.plan-drag-hold.ready')).toBeVisible()
  }
  await holdLibraryRow()
  await aim(page, slot(root, 'implant', 1))
  await expect(root.locator('.drop-compatible')).toHaveCount(0)
  await page.mouse.up()
  expect(await records(page)).toEqual(before)

  await holdLibraryRow()
  await aim(page, alpha, .18)
  await expect(alpha).toHaveAttribute('data-plan-drop-intent', 'before')
  await page.mouse.up()
  await expect(root.locator('.plan-list [data-plan-id]').first()).toHaveAttribute('data-plan-id', 'beta')
  const ordered = await records(page)
  expect(JSON.parse(ordered.layout).order).toEqual(['p:beta', 'p:alpha'])
  expect(ordered).toEqual({ ...before, layout: ordered.layout })
  await nativeDrop(page, item, slot(root, 'implant', 1))
  await expect(installed(root, 19540)).toBeVisible()
  expect(await records(page)).toEqual({ ...ordered, fitting: { ...before.fitting, dirty: true,
    plan: { ...before.fitting.plan, items: [{ kind: 'implant', slot: 1, typeId: 19540 }] } } })
})

test('sandboxed Electron copies a browser item into the fitting draft', async ({ baseURL }, info) => {
  test.skip(info.project.name !== 'new')
  const directory = mkdtempSync(join(tmpdir(), 'newfitlab-plan-item-drag-'))
  const env = Object.fromEntries(Object.entries(process.env).filter(([key, value]) =>
    value !== undefined && !['ELECTRON_RUN_AS_NODE', 'FITLAB_ENGINE_DLL', 'FITLAB_MARKET_CONSENT'].includes(key))) as Record<string, string>
  env.FITLAB_DEV_URL = baseURL!
  env.FITLAB_GUI_DATA_ROOT = directory
  env.FITLAB_ENGINE_EXECUTABLE = '__unavailable_plan_item_drag_synthetic_engine__'
  await runOwnedElectron(() => _electron.launch({ args: ['.'], env }), async app => {
    const page = await app.firstWindow()
    await page.waitForURL(url => url.origin === new URL(baseURL!).origin)
    const root = await openEditor(page, 'fitting', 'dark', true, baseURL)
    const before = await records(page)
    await nativeDrop(page, browserItem(root, 19540), slot(root, 'implant', 1))
    await expect(installed(root, 19540)).toBeVisible()
    expect(await records(page)).toEqual({ ...before, fitting: { ...before.fitting, dirty: true,
      plan: { ...before.fitting.plan, items: [{ kind: 'implant', slot: 1, typeId: 19540 }] } } })
    await root.getByRole('button', { name: t('en', 'workbenchTitle.close'), exact: true }).click()
    await expect(root).not.toBeVisible()
    await page.locator('.window-close').click()
    const quit = page.locator('#loadout-quit-dialog')
    const discard = quit.locator('[data-loadout-quit-choice="discard"]')
    await expect(quit).toContainText('Synthetic Alpha')
    await discard.click()
    await expect(quit).toContainText('Independent draft')
    const closed = app.waitForEvent('close')
    await discard.click()
    await closed
  })
})
