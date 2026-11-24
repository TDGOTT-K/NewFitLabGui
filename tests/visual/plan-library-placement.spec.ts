import { expect, test, type Locator, type Page } from '@playwright/test'
import type { CatalogQuery } from '../../src/lib/catalog/types'
import { t } from '../../src/lib/i18n/keyed/messages'

type Surface = 'characters' | 'fitting'
type Theme = 'dark' | 'light'
const key = 'newfitlab.gui.loadouts.v1'
const plans = Array.from({ length: 48 }, (_, index) => ({
  id: `placement-${index}`,
  name: index === 47 ? `Placement 47 — ${'W'.repeat(62)}` : `Placement ${String(index).padStart(2, '0')}`,
  items: [],
}))
const library = JSON.stringify({ version: 1, revision: 7, plans })
const viewports = [[1440, 900, 280], [1000, 720, 260], [640, 620, 200], [420, 600, 0]] as const

async function prepare(page: Page, surface: Surface, theme: Theme, corrupt = false) {
  await page.addInitScript(({ key, library, theme }) => {
    localStorage.setItem(key, library)
    localStorage.setItem('fitlab-language', 'zh-CN')
    localStorage.setItem('fitlab.theme', theme)
  }, { key, library: corrupt ? '{corrupt synthetic library' : library, theme })
  await page.goto('/#library')
  await page.locator('.library-row').first().click()
  await page.evaluate(async corrupt => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const unavailable = async () => ({ status: 'unavailable' as const, reason: 'synthetic unavailable' })
    const items = Array.from({ length: 35 }, (_, i) => {
      const name = `Layout item ${i + 1}`
      return { typeId: 991001 + i, name, englishName: name, groupId: 1, path: ['Category 20'] }
    })
    workbench.catalogClient = {
      source: 'engine',
      search: async ({ query }: CatalogQuery) => ({
        source: 'engine',
        items: corrupt ? [] : items.filter(item => item.name.toLowerCase().includes(query.toLowerCase())),
        ...(corrupt ? { unavailable: 'synthetic unavailable' } : {}),
      }),
      type: unavailable, rack: unavailable, requirements: unavailable, charges: unavailable,
      loadout: async () => ({ status: 'available', value: { kind: 'implant', slot: 1 } }),
    }
    workbench.engineClient = { evaluateFit: async () => { throw new Error('Synthetic analysis unavailable') } }
  }, corrupt)
  if (surface === 'characters') {
    await page.locator('header a[href="#characters"]').click()
    await page.locator('#plans-tab').click()
  } else {
    await page.locator('#implant-config').click()
    await page.locator('#plan-picker .loadout-manage').click()
  }
  const root = page.locator(surface === 'characters'
    ? '#plans-panel .connected-plans .loadout-plans' : '.loadout-dialog .loadout-plans')
  await expect(root).toBeVisible()
  expect(await page.locator('html').evaluate(node => node.classList.contains('light'))).toBe(theme === 'light')
  return root
}

async function geometry(root: Locator) {
  return root.evaluate(node => {
    const select = (selector: string) => node.querySelector<HTMLElement>(selector)!
    const library = select('.plan-library'), browser = select('.plan-browser'), editor = select('.plan-editor')
    const head = select('.plan-library-head'), body = select('.plan-library-body'), search = select('.plan-search')
    const list = select('.plan-list'), row = select('[data-plan-id]'), name = select('.plan-entry-name')
    const layout = getComputedStyle(node), band = getComputedStyle(library), libraryBody = getComputedStyle(body)
    const box = (element: Element) => {
      const { x, width, height, top, right, bottom, left } = element.getBoundingClientRect()
      return { x, width, height, top, right, bottom, left }
    }
    return {
      frame: box(node), band: box(library), browser: box(browser), editor: box(editor), body: box(body), search: box(search),
      density: {
        display: layout.display, span: band.gridColumn, libraryPadding: band.padding,
        headerPadding: getComputedStyle(head).padding, headerGap: getComputedStyle(head).gap,
        bodyPadding: libraryBody.padding, bodyGap: libraryBody.gap, direction: libraryBody.flexDirection,
        searchPadding: getComputedStyle(search).padding, searchFont: getComputedStyle(search).fontSize,
        rowPadding: getComputedStyle(row).padding, rowFont: getComputedStyle(row).fontSize,
        nameOverflow: getComputedStyle(name).textOverflow, nameWhiteSpace: getComputedStyle(name).whiteSpace,
      },
      visibleRows: list.clientHeight / row.offsetHeight, listScrolls: list.scrollHeight > list.clientHeight,
      horizontalOverflow: [node, library, body, list, browser, editor]
        .filter(element => element.scrollWidth > element.clientWidth + 1).map(element => element.className),
    }
  })
}

async function retainedInput(page: Page) {
  return page.evaluate(async key => {
    const store = '/src/lib/workbench/store.svelte.ts'
    const drafts = '/src/lib/loadouts/draft.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ store)
    const { loadoutDrafts } = await import(/* @vite-ignore */ drafts)
    return JSON.stringify({ saved: localStorage.getItem(key), fit: workbench.input, past: workbench.past.length,
      future: workbench.future.length, characters: loadoutDrafts.characters.plan, fitting: loadoutDrafts.fitting.plan })
  }, key)
}

for (const surface of ['characters', 'fitting'] as const) for (const theme of ['dark', 'light'] as const) {
  test(`full-width plan library geometry, scroll and consent in ${surface}/${theme}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const root = await prepare(page, surface, theme)
    const rows = root.locator('[data-plan-id]'), catalog = root.locator('.catalog-list [data-type-id]')
    await expect(rows).toHaveCount(plans.length)
    await expect(catalog).toHaveCount(35)

    // Match the measured public layout dimensions within each current surface's own frame.
    for (const [width, height, browserWidth] of viewports) {
      await page.setViewportSize({ width, height })
      const { frame, band, body, browser, editor, search, density, visibleRows, listScrolls, horizontalOverflow } = await geometry(root)
      expect(density).toEqual({
        display: 'grid', span: '1 / -1', libraryPadding: '0px', headerPadding: '8px 12px', headerGap: '12px',
        bodyPadding: '0px 12px 10px', bodyGap: '7px', direction: 'column', searchPadding: '7px', searchFont: '11px',
        rowPadding: '5px 9px', rowFont: '11px', nameOverflow: 'ellipsis', nameWhiteSpace: 'nowrap',
      })
      expect(body.height).toBe(height <= 720 ? 160 : 205)
      if (width === 1440) expect(band.height).toBe(256)
      expect(search.width).toBe(240)
      expect(band.x).toBeCloseTo(frame.x + 1, 1)
      expect(band.width).toBeCloseTo(frame.width - 2, 1)
      expect(browser.top).toBeCloseTo(band.bottom, 1)
      expect(editor.bottom).toBeCloseTo(frame.bottom - 1, 1)
      if (browserWidth) {
        expect(browser.width).toBe(browserWidth)
        expect(browser.right).toBeCloseTo(editor.left, 1)
        expect(browser.top).toBeCloseTo(editor.top, 1)
      } else {
        expect(browser.width).toBeCloseTo(band.width, 1)
        expect(browser.bottom).toBeCloseTo(editor.top, 1)
      }
      expect(Math.min(browser.height, editor.height)).toBeGreaterThan(48)
      expect(visibleRows).toBeGreaterThan(2)
      expect(listScrolls).toBe(true)
      expect(horizontalOverflow).toEqual([])
      if (width === 1440 || width === 420) await root.screenshot({ path: info.outputPath(`plan-band-${width}.png`) })
    }

    const search = root.locator('.plan-search'), browserSearch = root.locator('.plan-item-search')
    await rows.last().scrollIntoViewIfNeeded()
    await expect(rows.last()).toBeInViewport()
    await catalog.last().scrollIntoViewIfNeeded()
    await expect(catalog.last()).toBeInViewport()
    await browserSearch.fill('Layout item 31')
    await expect(catalog).toHaveCount(1)
    await search.fill('Placement 31')
    await expect(rows).toHaveCount(1)
    await rows.first().click()
    await expect(rows.first()).toHaveAttribute('aria-pressed', 'true')
    await root.getByRole('button', { name: t('zh-CN', 'loadouts.editName'), exact: true }).click()
    const rename = root.locator('.plan-name-input')
    await rename.fill('Unsaved layout fixture')
    await rename.press('Enter')
    await expect(root.locator('.plan-name-heading')).toHaveText('Unsaved layout fixture')
    const before = await retainedInput(page)
    await root.getByRole('button', { name: t('zh-CN', 'characters.save'), exact: true }).scrollIntoViewIfNeeded()
    await expect(root.getByRole('button', { name: t('zh-CN', 'characters.save'), exact: true })).toBeInViewport()
    await search.fill('Placement 32')
    await rows.first().click()
    const confirmation = page.locator('.plan-confirm[open]')
    await expect(confirmation).toBeVisible()
    await confirmation.getByRole('button', { name: t('zh-CN', 'workbenchTitle.cancel'), exact: true }).click()
    await search.fill('')
    await expect(root.locator('[data-plan-id="placement-31"]')).toHaveAttribute('aria-pressed', 'true')
    await expect(browserSearch).toHaveValue('Layout item 31')
    await expect(root.locator('.plan-name-heading')).toHaveText('Unsaved layout fixture')
    expect(await retainedInput(page)).toBe(before)
    expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(library)
  })
}

for (const surface of ['characters', 'fitting'] as const) {
  test(`plan library and catalog errors remain visible in the separate ${surface} panes`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const root = await prepare(page, surface, 'dark', true)
    await expect(root.locator('.plan-library [role="alert"]')).toHaveText(t('zh-CN', 'loadouts.libraryCorrupt'))
    await expect(root.locator('.plan-browser [role="alert"]')).toHaveText(t('zh-CN', 'characters.plansCatalogUnavailable'))
    await root.locator('.plan-library').getByRole('button', { name: t('zh-CN', 'loadouts.new'), exact: true }).click()
    await expect(root.getByRole('button', { name: t('zh-CN', 'characters.save'), exact: true })).toBeDisabled()
    expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe('{corrupt synthetic library')
  })
}
