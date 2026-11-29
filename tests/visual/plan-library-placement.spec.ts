import { expect, test, type Locator, type Page } from '@playwright/test'
import type { CatalogQuery } from '../../src/lib/catalog/types'
import { t } from '../../src/lib/i18n/keyed/messages'
import { PLAN_WORKSPACE_SIZE_KEY } from '../../src/lib/loadouts/workspace-size'

type Surface = 'characters' | 'fitting'
type Theme = 'dark' | 'light'
const key = 'newfitlab.gui.loadouts.v1'
const plans = Array.from({ length: 48 }, (_, index) => ({
  id: `placement-${index}`,
  name: index === 47 ? `Placement 47 — ${'W'.repeat(62)}` : `Placement ${String(index).padStart(2, '0')}`,
  items: [],
}))
const library = JSON.stringify({ version: 1, revision: 7, plans })
const viewports = [[1440, 900], [1000, 720], [640, 620], [420, 600]] as const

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
      clientWidth: node.clientWidth, clientHeight: node.clientHeight, headHeight: head.offsetHeight,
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
    for (const [width, height] of viewports) {
      await page.setViewportSize({ width, height })
      const heightHandle = root.getByRole('separator', { name: t('zh-CN', 'loadouts.resizeLibrary') })
      const widthHandle = root.getByRole('separator', { name: t('zh-CN', 'loadouts.resizeBrowser') })
      await expect.poll(async () => {
        const { clientHeight, headHeight, body, browser, band, clientWidth } = await geometry(root)
        return { height: body.height - Math.min(205, Math.max(100, clientHeight - headHeight - 220)),
          width: browser.width - (width <= 500 ? band.width : Math.min(260, Math.max(160, clientWidth - 300))) }
      }).toEqual({ height: 0, width: 0 })
      const { frame, band, browser, editor, search, density, visibleRows, listScrolls, horizontalOverflow } = await geometry(root)
      expect(density).toEqual({
        display: 'grid', span: '1 / -1', libraryPadding: '0px', headerPadding: '8px 12px', headerGap: '12px',
        bodyPadding: '0px 12px 10px', bodyGap: '7px', direction: 'column', searchPadding: '7px', searchFont: '11px',
        rowPadding: '5px 9px', rowFont: '11px', nameOverflow: 'ellipsis', nameWhiteSpace: 'nowrap',
      })
      const heightBox = (await heightHandle.boundingBox())!
      expect(heightBox.height).toBe(8)
      expect(heightBox.y + 4).toBeCloseTo(band.bottom, 1)
      if (width === 1440) expect(band.height).toBe(256)
      expect(search.width).toBe(240)
      expect(band.x).toBeCloseTo(frame.x + 1, 1)
      expect(band.width).toBeCloseTo(frame.width - 2, 1)
      expect(browser.top).toBeCloseTo(band.bottom, 1)
      expect(editor.bottom).toBeCloseTo(frame.bottom - 1, 1)
      if (width > 500) {
        const widthBox = (await widthHandle.boundingBox())!
        expect(widthBox.y).toBeCloseTo(band.bottom, 1)
        expect(widthBox.width).toBe(8)
        expect(widthBox.x + 4).toBeCloseTo(browser.right, 1)
        expect(browser.right).toBeCloseTo(editor.left, 1)
        expect(browser.top).toBeCloseTo(editor.top, 1)
      } else {
        await expect(widthHandle).toBeHidden()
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

const sizeBytes = (page: Page) => page.evaluate(key => localStorage.getItem(key), PLAN_WORKSPACE_SIZE_KEY)
const heightSplitter = (root: Locator) => root.getByRole('separator', { name: t('zh-CN', 'loadouts.resizeLibrary') })
const widthSplitter = (root: Locator) => root.getByRole('separator', { name: t('zh-CN', 'loadouts.resizeBrowser') })
const expectSize = async (root: Locator, width: number, height: number) => {
  await expect(widthSplitter(root)).toHaveAttribute('aria-valuenow', String(width))
  await expect(heightSplitter(root)).toHaveAttribute('aria-valuenow', String(height))
}

test('splitter pointer, cancellation, keyboard and independent resets preserve the fitting draft', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  const root = await prepare(page, 'fitting', 'dark')
  const width = widthSplitter(root), height = heightSplitter(root)
  await expect(width).toHaveAttribute('aria-orientation', 'vertical')
  await expect(height).toHaveAttribute('aria-orientation', 'horizontal')
  await expectSize(root, 260, 205)
  await root.getByRole('button', { name: t('zh-CN', 'loadouts.editName'), exact: true }).click()
  await root.locator('.plan-name-input').fill('Unsaved splitter fixture')
  await root.locator('.plan-name-input').press('Enter')
  const before = await retainedInput(page)

  const bounds = (await width.boundingBox())!
  const x = bounds.x + 4, y = bounds.y + 20
  await page.mouse.move(x, y)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(x + 20, y)
  await page.mouse.up({ button: 'right' })
  expect(await sizeBytes(page)).toBeNull()
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 40, y + 30, { steps: 3 })
  await expectSize(root, 300, 205)
  await expect(width).toHaveAttribute('data-dragging', 'width')
  await expect(width).toBeFocused()
  expect(await sizeBytes(page)).toBeNull()
  await page.mouse.up()
  await expect(width).not.toHaveAttribute('data-dragging')
  expect(JSON.parse((await sizeBytes(page))!)).toEqual({ width: 300, height: 205 })

  await height.evaluate(element => element.addEventListener('pointerdown', event => {
    element.dataset.testPointer = String((event as PointerEvent).pointerId)
  }, { once: true }))
  const band = (await height.boundingBox())!
  await page.mouse.move(band.x + 70, band.y + 4)
  await page.mouse.down()
  await page.mouse.move(band.x + 91, band.y - 16, { steps: 3 })
  await expectSize(root, 300, 185)
  await height.evaluate(element => {
    const pointerId = Number(element.dataset.testPointer)
    if (!element.hasPointerCapture(pointerId)) throw new Error('pointer capture was not held')
    element.dispatchEvent(new PointerEvent('pointercancel', { pointerId, bubbles: true }))
    if (element.hasPointerCapture(pointerId)) throw new Error('pointercancel did not release capture')
  })
  await page.mouse.move(band.x + 100, band.y - 16)
  await expect(height).not.toHaveAttribute('data-dragging')
  expect(JSON.parse((await sizeBytes(page))!)).toEqual({ width: 300, height: 185 })
  await page.mouse.up()

  await height.press('ArrowRight')
  await expectSize(root, 300, 185)
  await height.press('Shift+ArrowDown')
  await width.press('ArrowLeft')
  await expectSize(root, 290, 215)
  await width.dblclick()
  await expectSize(root, 260, 215)
  await height.press('ArrowUp')
  await width.press('Shift+ArrowRight')
  await height.press('ArrowUp')
  await expectSize(root, 290, 195)
  await height.dblclick()
  await expectSize(root, 290, 205)
  expect(JSON.parse((await sizeBytes(page))!)).toEqual({ width: 290, height: 205 })
  expect(await retainedInput(page)).toBe(before)
})

test('splitter preferences survive clamping, hidden measurement and cross-editor reentry', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  const root = await prepare(page, 'characters', 'light'), body = root.locator('.plan-library-body')
  await widthSplitter(root).press('Shift+ArrowRight')
  await heightSplitter(root).press('Shift+ArrowDown')
  await expectSize(root, 290, 235)
  const raw = await sizeBytes(page), before = await retainedInput(page)
  await page.setViewportSize({ width: 520, height: 460 })
  for (const handle of [heightSplitter(root), widthSplitter(root)]) {
    await expect.poll(() => handle.evaluate(node => node.getAttribute('aria-valuenow') === node.getAttribute('aria-valuemax'))).toBe(true)
  }
  await body.evaluate(node => { (node as HTMLElement).hidden = true })
  await expect(heightSplitter(root)).toBeHidden()
  await expect(widthSplitter(root)).toBeVisible()
  await root.evaluate(node => { node.style.display = 'none' })
  await expect(widthSplitter(root)).toBeHidden()
  await page.setViewportSize({ width: 1440, height: 900 })
  await root.evaluate(node => { node.style.removeProperty('display') })
  await body.evaluate(node => { (node as HTMLElement).hidden = false })
  await expectSize(root, 290, 235)
  expect(await sizeBytes(page)).toBe(raw)
  expect(await retainedInput(page)).toBe(before)

  await page.locator('header a[href="#fitting"]').click()
  await page.locator('#implant-config').click()
  await page.locator('#plan-picker .loadout-manage').click()
  const fitting = page.locator('.loadout-dialog .loadout-plans')
  await expectSize(fitting, 290, 235)
  await widthSplitter(fitting).press('ArrowRight')
  await page.locator('.loadout-dialog').getByRole('button', { name: t('zh-CN', 'workbenchTitle.close'), exact: true }).click()
  await page.locator('header a[href="#characters"]').click()
  await page.locator('#plans-tab').click()
  await expectSize(root, 300, 235)
  expect(await retainedInput(page)).toBe(before)
})

test('splitter storage failures leave the library usable and preserve original bytes', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await page.addInitScript(sizeKey => {
    localStorage.setItem(sizeKey, '{corrupt synthetic workspace size')
    const set = Storage.prototype.setItem, get = Storage.prototype.getItem
    Storage.prototype.getItem = function(key) {
      if (key === sizeKey) throw new Error('synthetic read failure')
      return get.call(this, key)
    }
    Storage.prototype.setItem = function(key, value) {
      if (key === sizeKey) throw new Error('synthetic write failure')
      return set.call(this, key, value)
    }
  }, PLAN_WORKSPACE_SIZE_KEY)
  const root = await prepare(page, 'characters', 'dark')
  await expectSize(root, 260, 205)
  await widthSplitter(root).press('ArrowRight')
  await expectSize(root, 270, 205)
  expect(await page.evaluate(key => localStorage[key], PLAN_WORKSPACE_SIZE_KEY)).toBe('{corrupt synthetic workspace size')
  await root.locator('[data-plan-id="placement-1"]').click()
  await expect(root.locator('.plan-name-heading')).toHaveText('Placement 01')
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(library)
})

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
