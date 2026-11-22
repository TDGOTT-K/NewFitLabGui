import { expect, test, type Page } from '@playwright/test'
import fixture from '../../reference/fixture.json' with { type: 'json' }
import type { CatalogQuery, CatalogResults } from '../../src/lib/catalog/types'
import type { PersonalFitBridge, PersonalLibrary } from '../../src/lib/library/personal.svelte'

const draftKey = 'newfitlab.gui.fixture-drafts.v1'
const panes = ['.fitting', '.inspector', '#tree']
const first = [[71, 31], [62, 21], [53, 43]]
const second = [[41, 17], [82, 37], [94, 25]]
const zero = [[0, 0], [0, 0], [0, 0]]
type CatalogMode = 'full' | 'short' | 'error'

declare global {
  interface Window {
    scrollCatalog: {
      mode: CatalogMode
      hold: boolean
      received: number
      finished: number
      release: Record<number, () => void>
    }
    scrollLibraryWrites: string[]
  }
}

test.beforeEach(({}, info) => { test.skip(info.project.name !== 'new', 'Workbench interactions only') })

async function forceOverflow(page: Page) {
  // Keep the actual public fixture and rendered controls. Give each pane
  // overflow in both axes even where its fixture normally wraps or fits.
  await page.addStyleTag({ content: `
    .fitting #slots, .inspector #ship { min-width: 1100px; }
    .inspector #ship { min-height: 820px; }
    #tree:has(> details:nth-of-type(2)) > details > summary { min-width: 420px; min-height: 160px; }
  ` })
}

async function readScroll(page: Page) {
  return page.evaluate(selectors => selectors.map(selector => {
    const pane = document.querySelector(selector)!
    return [pane.scrollTop, pane.scrollLeft]
  }), panes)
}

async function setScroll(page: Page, offsets: number[][]) {
  await page.evaluate(({ selectors, offsets }) => selectors.forEach((selector, index) => {
    const pane = document.querySelector(selector)!
    pane.scrollTo({ top: offsets[index]![0], left: offsets[index]![1], behavior: 'instant' })
  }), { selectors: panes, offsets })
  await expect.poll(() => readScroll(page)).toEqual(offsets)
}

async function readDraft(page: Page) {
  return page.evaluate(async key => {
    const storePath = '/src/lib/workbench/store.svelte.ts'
    const libraryPath = '/src/lib/library/personal.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ storePath)
    const { personalLibrary } = await import(/* @vite-ignore */ libraryPath)
    return JSON.stringify({ snapshot: workbench.snapshot(), past: workbench.past, future: workbench.future,
      dirty: workbench.dirty, revision: workbench.revision, selected: workbench.selectedTarget, filter: workbench.catalogFilter,
      record: localStorage.getItem(key), fits: personalLibrary.fits, selectedId: personalLibrary.selectedId,
      writes: window.scrollLibraryWrites })
  }, draftKey)
}

async function expectEditor(page: Page) {
  await expect(page.locator('#editor-page')).toBeVisible()
  await expect(page.locator('#slots')).toHaveAttribute('data-source', 'display-fixture')
}

async function expectCatalog(page: Page) {
  await expect(page.locator('#tree')).toHaveAttribute('aria-busy', 'false')
  await expect(page.locator('#tree > details').first()).toBeVisible()
}

async function startFixture(page: Page, theme: 'dark' | 'light', controlled = false) {
  await page.addInitScript(theme => { localStorage.setItem('fitlab.theme', theme) }, theme)
  await page.goto('/#library', { waitUntil: 'domcontentloaded' })
  if (controlled) await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const catalog = workbench.catalogClient
    const search = catalog.search.bind(catalog)
    const control: Window['scrollCatalog'] = { mode: 'full', hold: false, received: 0, finished: 0, release: {} }
    window.scrollCatalog = control
    catalog.search = async (request: CatalogQuery): Promise<CatalogResults> => {
      const id = ++control.received, mode = control.mode
      // Deliberately finish obsolete replies too. The view owns the guard.
      if (control.hold) await new Promise<void>(resolve => { control.release[id] = resolve })
      control.finished++
      if (mode === 'error') throw new Error('Synthetic catalog failure')
      const result = await search(request)
      return mode === 'short' ? { ...result, items: result.items.slice(0, 1) } : result
    }
  })
  await forceOverflow(page)
  await page.locator('.library-row').click()
  await expectEditor(page)
  await expectCatalog(page)
}

for (const theme of ['dark', 'light'] as const) {
  test(`same workbench recovers independent pane offsets through route history in ${theme}`, async ({ page }) => {
    await startFixture(page, theme)
    await page.locator('#rename-fit').click()
    await page.locator('.fit-name-input').fill('Synthetic scroll draft')
    await page.locator('.fit-name-input').press('Enter')
    await page.locator('#undo').click() // Keep a redo entry and a retained fixture record.
    const before = await readDraft(page)
    await setScroll(page, first)
    await page.locator('header a[href="#characters"]').click()
    await expect(page.locator('#editor-page')).toHaveCount(0)
    await page.goBack()
    await expectEditor(page)
    await expectCatalog(page)
    await expect.poll(() => readScroll(page)).toEqual(first)
    await setScroll(page, second)
    await page.locator('#fit-library').press('Enter')
    await expect(page).toHaveURL(/#library$/)
    await expect(page.locator('#editor-page')).toHaveCount(0)
    await page.goBack()
    await expectEditor(page)
    await expectCatalog(page)
    await expect.poll(() => readScroll(page)).toEqual(second)
    expect(await readDraft(page)).toBe(before)
  })
}

test('catalog reentry carries a pending offset across visits and drops stale replies', async ({ page }) => {
  await startFixture(page, 'dark', true)
  // The real edit queue owns this cargo action. Hold its public catalog
  // metadata while the workbench view unmounts, then let the edit commit once.
  const typeId = fixture.fits[0]!.shipId
  await page.evaluate(async typeId => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const catalog = workbench.catalogClient
    const original = catalog.type.bind(catalog)
    const held = new Promise<void>(resolve => { window.scrollCatalog.release[0] = resolve })
    catalog.type = async (id: number) => { await held; return original(id) }
    workbench.selectedTarget = { bay: 'cargo' }
    void workbench.requestEquipmentEdit({ typeId, gesture: 'keyboard', target: { bay: 'cargo' } })
  }, typeId)
  const before = await readDraft(page)
  await setScroll(page, first)
  const leave = async () => {
    await page.locator('header a[href="#characters"]').click()
    await expect(page.locator('#editor-page')).toHaveCount(0)
  }
  const backWhilePending = async (received: number) => {
    await page.goBack()
    await expectEditor(page)
    await expect(page.locator('#tree')).toHaveAttribute('aria-busy', 'true')
    await expect.poll(() => page.evaluate(() => window.scrollCatalog.received)).toBe(received)
  }
  await page.evaluate(() => { window.scrollCatalog.hold = true })
  await leave()
  await backWhilePending(2)
  expect(await readScroll(page)).toEqual([first[0], first[1], [0, 0]])
  await leave()
  await backWhilePending(3)
  await page.evaluate(() => window.scrollCatalog.release[2]!())
  await expect.poll(() => page.evaluate(() => window.scrollCatalog.finished)).toBe(2)
  await expect(page.locator('#tree')).toHaveAttribute('aria-busy', 'true')
  await page.evaluate(() => window.scrollCatalog.release[3]!())
  await expectCatalog(page)
  await expect.poll(() => readScroll(page)).toEqual(first)

  await leave()
  await backWhilePending(4)
  // Wheel against the pending tree before its reply. The newer user intent
  // owns the pane even when its current content has no scroll range.
  await page.locator('#tree').dispatchEvent('wheel', { deltaY: 64 })
  await page.evaluate(() => window.scrollCatalog.release[4]!())
  await expectCatalog(page)
  expect(await readScroll(page)).toEqual([first[0], first[1], [0, 0]])
  expect(await page.evaluate(() => window.scrollCatalog.received)).toBe(4)
  expect(await readDraft(page)).toBe(before)
  await page.evaluate(() => window.scrollCatalog.release[0]!())
  await expect(page.locator(`[data-bay="cargo"] img[src*="/${typeId}/"]`)).toHaveCount(1)
})

test('short and failed catalog pages settle without fetching more or replaying an old offset', async ({ page }) => {
  await startFixture(page, 'light', true)
  const revisit = async (mode: CatalogMode, count: number) => {
    await setScroll(page, first)
    await page.evaluate(mode => { window.scrollCatalog.mode = mode }, mode)
    await page.locator('#fit-library').click()
    await expect(page.locator('#editor-page')).toHaveCount(0)
    await page.goBack()
    await expectEditor(page)
    await expect(page.locator('#tree')).toHaveAttribute('aria-busy', 'false')
    await expect.poll(() => readScroll(page)).toEqual([first[0], first[1], [0, 0]])
    expect(await page.evaluate(() => window.scrollCatalog.received)).toBe(count)
  }
  await revisit('short', 2)
  await expect(page.locator('#tree > details')).toHaveCount(1)
  await page.evaluate(() => { window.scrollCatalog.mode = 'full' })
  // Explicit query changes own ordinary rendering and do not replay a visit.
  await page.locator('#search').fill('I')
  await expect.poll(() => page.evaluate(() => window.scrollCatalog.received)).toBe(3)
  await expectCatalog(page)
  await page.locator('#search').fill('')
  await expect.poll(() => page.evaluate(() => window.scrollCatalog.received)).toBe(4)
  await expectCatalog(page)
  await revisit('error', 5)
  await expect(page.locator('#tree [role="status"]')).toBeVisible()
})

test('dirty Cancel preserves the current pane offsets while reopen and deletion retire them', async ({ page }) => {
  const record = { id: 'personal-12345678-1234-1234-1234-123456789abc', name: 'Synthetic scroll record',
    notes: '', tags: [], characterName: '', request: { schemaVersion: 'fit-eval-v1' as const,
      hullTypeId: fixture.fits[0]!.shipId, modules: [], drones: [], cargo: null, implants: [], boosters: [],
      skills: { defaultLevel: 0, levels: {} } } }
  await page.addInitScript(record => {
    const library: PersonalLibrary = { version: 1, fits: [record], selectedId: record.id }
    window.scrollLibraryWrites = []
    const reply = () => ({ ok: true as const, library: structuredClone(library) })
    const bridge: PersonalFitBridge = {
      list: async () => reply(),
      save: async () => { window.scrollLibraryWrites.push('save'); return { ok: false, code: 'LIBRARY_IO' } },
      select: async id => { window.scrollLibraryWrites.push('select'); library.selectedId = id; return reply() },
      delete: async () => { window.scrollLibraryWrites.push('delete'); library.fits = []; library.selectedId = null; return reply() },
    }
    Object.assign(window, { fitlabPersonalFits: bridge })
  }, record)
  await page.goto('/#library', { waitUntil: 'domcontentloaded' })
  await expectEditor(page)
  await expectCatalog(page)
  await forceOverflow(page)
  await page.locator('#rename-fit').click()
  await page.locator('.fit-name-input').fill('Unsaved scroll name')
  await page.locator('.fit-name-input').press('Enter')
  const before = await readDraft(page)
  await setScroll(page, first)
  await page.locator('#fit-library').click()
  const row = page.locator(`[data-fit-id="${record.id}"]`)
  await row.click()
  const guard = page.locator('#draft-transition-dialog')
  await expect(guard).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(guard).not.toBeVisible()
  expect(await readDraft(page)).toBe(before)
  await page.goBack()
  await expectEditor(page)
  await expectCatalog(page)
  await expect.poll(() => readScroll(page)).toEqual(first)
  expect(await readDraft(page)).toBe(before)
  await page.locator('#fit-library').click()
  await row.click()
  await guard.locator('[data-draft-choice="discard"]').click()
  await expect(page.locator('#editor-page h1')).toHaveText(record.name)
  await expectEditor(page)
  await expectCatalog(page)
  expect(await readScroll(page)).toEqual(zero)
  await setScroll(page, second)
  await page.locator('#fit-library').click()
  await row.click({ button: 'right' })
  await page.locator('.library-row-menu .danger').click()
  await page.locator('#library-confirm-delete').click()
  await expect(row).toHaveCount(0)
  await page.goBack()
  await expect(page).toHaveURL(/#library$/)
  await expect(page.locator('#editor-page')).toHaveCount(0)
  expect(await page.evaluate(() => window.scrollLibraryWrites)).toEqual(['select', 'select', 'delete'])
})
