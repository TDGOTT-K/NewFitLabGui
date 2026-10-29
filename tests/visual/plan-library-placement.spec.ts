import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { t } from '../../src/lib/i18n/keyed/messages'

type Surface = 'characters' | 'fitting'
type Theme = 'dark' | 'light'
const key = 'newfitlab.gui.loadouts.v1'
const plans = Array.from({ length: 64 }, (_, index) => ({
  id: `placement-${index}`, name: index === 63 ? `Placement 63 — ${'W'.repeat(62)}`
    : `Placement ${String(index).padStart(2, '0')} — synthetic plan`, items: [],
}))
const library = JSON.stringify({ version: 1, revision: 7, plans })
const viewports = [
  { width: 1440, height: 900 }, { width: 1000, height: 720 },
  { width: 640, height: 620 }, { width: 420, height: 600 },
]

// Synthetic basic ID-array records and negative-only catalog/engine bridge.
// This exercises production UI layout, not successful Host metadata/admission.
async function prepare(page: Page, surface: Surface, theme: Theme, problem?: 'corrupt' | 'unavailable') {
  await page.addInitScript(({ theme, key, library, problem }) => {
    localStorage.setItem('fitlab-language', 'zh-CN')
    localStorage.setItem('fitlab.theme', theme)
    localStorage.setItem(key, problem === 'corrupt' ? '{invalid synthetic library' : library)
    const originalGet = Storage.prototype.getItem, originalSet = Storage.prototype.setItem
    const state = { writes: 0, evaluations: 0 }
    Object.assign(window, { placementEffects: state })
    Storage.prototype.getItem = function (name) {
      if (this === localStorage && name === key && problem === 'unavailable') throw new Error('synthetic unavailable')
      return originalGet.call(this, name)
    }
    Storage.prototype.setItem = function (name, value) {
      if (this === localStorage && name === key) state.writes++
      originalSet.call(this, name, value)
    }
  }, { theme, key, library, problem })
  await page.goto('/#library')
  await page.locator('.library-row').first().click()
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const unavailable = async () => ({ status: 'unavailable' as const, reason: 'synthetic-unavailable' })
    workbench.catalogClient = {
      source: 'unavailable',
      search: async () => ({ source: 'unavailable', items: [], unavailable: 'synthetic-unavailable' }),
      type: unavailable, requirements: unavailable, rack: unavailable, charges: unavailable, loadout: unavailable,
    }
    workbench.engineClient = { evaluateFit: async () => {
      (window as unknown as { placementEffects: { evaluations: number } }).placementEffects.evaluations++
      throw new Error('synthetic-unavailable')
    } }
  })
  if (surface === 'characters') {
    await page.locator('header a[href="#characters"]').click()
    await page.locator('#plans-tab').click()
  } else await page.locator('#implant-config').click()
  const root = page.locator(surface === 'characters'
    ? '#plans-panel .connected-plans .loadout-plans' : '.loadout-dialog .loadout-plans')
  await expect(root).toBeVisible()
  await expect(root.locator('.plan-browser [role="alert"]')).toBeVisible()
  expect(await page.locator('html').evaluate(node => node.classList.contains('light'))).toBe(theme === 'light')
  return root
}

async function sideEffects(page: Page) {
  return page.evaluate(async key => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    return {
      raw: localStorage.getItem(key), input: JSON.stringify(workbench.input),
      effects: { ...(window as unknown as { placementEffects: { writes: number; evaluations: number } }).placementEffects },
    }
  }, key)
}

async function measure(root: Locator, old = false) {
  return root.evaluate((node, old) => {
    const child = (selector: string) => node.querySelector<HTMLElement>(selector)!
    const box = (element: Element) => {
      const rect = element.getBoundingClientRect()
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, right: rect.right, bottom: rect.bottom }
    }
    const body = child(old ? '#plan-library-body' : '.plan-library-body')
    const list = child('.plan-list'), row = list.querySelector<HTMLElement>('button')!
    const search = body.querySelector<HTMLInputElement>('input')!
    const style = getComputedStyle(node), library = child('.plan-library')
    const libraryStyle = getComputedStyle(library), bodyStyle = getComputedStyle(body)
    const headerStyle = getComputedStyle(child('.plan-library-head')), searchStyle = getComputedStyle(search)
    const rowStyle = getComputedStyle(row), nameStyle = getComputedStyle(row.querySelector('span')!)
    return {
      root: box(node), library: box(library), body: box(body), browser: box(child('.plan-browser')),
      editor: box(child('.plan-editor')), list: box(list), row: box(row), search: box(search),
      structural: { display: style.display, gridColumn: libraryStyle.gridColumn, libraryPadding: libraryStyle.padding,
        borderBottom: libraryStyle.borderBottomWidth, bodyPadding: bodyStyle.padding, bodyGap: bodyStyle.gap,
        bodyDirection: bodyStyle.flexDirection, headerPadding: headerStyle.padding, headerGap: headerStyle.gap,
        searchPadding: searchStyle.padding, searchFont: searchStyle.fontSize, rowPadding: rowStyle.padding,
        rowFont: rowStyle.fontSize, nameFont: nameStyle.fontSize, nameWhiteSpace: nameStyle.whiteSpace,
        nameOverflow: nameStyle.textOverflow },
      columns: style.gridTemplateColumns, rows: style.gridTemplateRows, searchColor: searchStyle.color,
      background: style.backgroundColor, borderColor: libraryStyle.borderBottomColor,
      listScrollHeight: list.scrollHeight, listClientHeight: list.clientHeight,
      listOverflow: getComputedStyle(list).overflowY,
      horizontalOverflow: [node, library, body, list, child('.plan-browser'), child('.plan-editor')]
        .filter(element => element.scrollWidth > element.clientWidth + 1).map(element => element.className),
    }
  }, old)
}

function relationship(value: Awaited<ReturnType<typeof measure>>, narrow: boolean) {
  expect(value.structural.display).toBe('grid')
  expect(value.structural.gridColumn).toBe('1 / -1')
  expect(value.library.x).toBeCloseTo(value.root.x + 1, 0)
  expect(value.library.width).toBeCloseTo(value.root.width - 2, 0)
  expect(value.library.bottom).toBeLessThanOrEqual(value.browser.y + 1)
  expect(value.library.bottom).toBeLessThanOrEqual(value.editor.y + 1)
  expect(value.browser.height).toBeGreaterThan(30)
  expect(value.editor.height).toBeGreaterThan(30)
  expect(value.editor.bottom).toBeLessThanOrEqual(value.root.bottom + 1)
  if (narrow) {
    expect(value.browser.x).toBeCloseTo(value.editor.x, 0)
    expect(value.browser.bottom).toBeLessThanOrEqual(value.editor.y + 1)
  } else {
    expect(value.browser.y).toBeCloseTo(value.editor.y, 0)
    expect(value.browser.right).toBeCloseTo(value.editor.x, 0)
  }
  expect(value.horizontalOverflow).toEqual([])
  expect(value.listOverflow).toBe('auto')
  expect(value.listScrollHeight).toBeGreaterThan(value.listClientHeight)
  expect(value.list.height / value.row.height).toBeGreaterThan(2)
}

for (const theme of ['dark', 'light'] as const) for (const surface of ['characters', 'fitting'] as const) {
  for (const viewport of viewports) test(`plan band geometry/density ${surface}/${theme}/${viewport.width}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    await page.setViewportSize(viewport)
    const root = await prepare(page, surface, theme)
    await expect(root.locator('.plan-list button')).toHaveCount(plans.length)
    const before = await sideEffects(page), value = await measure(root)
    relationship(value, viewport.width <= 500)
    expect(value.body.height).toBe(viewport.height <= 720 ? 160 : 205)
    expect(value.structural).toMatchObject({ libraryPadding: '0px', headerPadding: '8px 12px', headerGap: '12px',
      bodyPadding: '0px 12px 10px', bodyGap: '7px', bodyDirection: 'column', searchPadding: '7px',
      searchFont: '11px', rowPadding: '7px 9px', rowFont: '11px', nameWhiteSpace: 'nowrap', nameOverflow: 'ellipsis' })
    expect(value.search.width).toBeLessThanOrEqual(240)
    expect(value.search.width).toBeLessThanOrEqual(value.body.width - 24)
    await root.locator('.plan-list button').last().scrollIntoViewIfNeeded()
    await expect(root.locator('.plan-list button').last()).toBeInViewport()
    if (viewport.width === 420) expect(await root.locator('.plan-list button span').last()
      .evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true)
    expect(await sideEffects(page)).toEqual(before)
  })

  test(`plan band search/selection/dirty Cancel ${surface}/${theme}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const root = await prepare(page, surface, theme), before = await sideEffects(page)
    const search = root.getByRole('textbox', { name: t('zh-CN', 'characters.searchPlans'), exact: true })
    await search.fill('Placement 31')
    await expect(root.locator('.plan-list button')).toHaveCount(1)
    await root.locator('.plan-list button').click()
    await expect(root.locator('.plan-list button')).toHaveAttribute('aria-pressed', 'true')
    const name = root.getByRole('textbox', { name: t('zh-CN', 'loadouts.name'), exact: true })
    await name.fill('Unsaved layout fixture')
    await page.setViewportSize({ width: 420, height: 600 })
    await expect(name).toHaveValue('Unsaved layout fixture')
    await search.fill('Placement 32')
    await root.locator('.plan-list button').click()
    const confirm = page.locator('.plan-confirm[open]')
    await expect(confirm).toBeVisible()
    await confirm.getByRole('button', { name: t('zh-CN', 'workbenchTitle.cancel'), exact: true }).click()
    await expect(name).toHaveValue('Unsaved layout fixture')
    await search.fill('')
    await expect(root.locator('.plan-list button[aria-pressed=true]')).toHaveText(plans[31]!.name)
    expect(await sideEffects(page)).toEqual(before)
  })

  for (const problem of ['corrupt', 'unavailable'] as const) test(`plan band retained ${problem} guard ${surface}/${theme}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const root = await prepare(page, surface, theme, problem)
    await expect(root.locator('.plan-library [role="alert"]')).toHaveText(t('zh-CN', problem === 'corrupt'
      ? 'loadouts.libraryCorrupt' : 'loadouts.libraryUnavailable'))
    await root.getByRole('button', { name: t('zh-CN', 'loadouts.new'), exact: true }).click()
    await expect(root.getByRole('button', { name: t('zh-CN', 'characters.save'), exact: true })).toBeDisabled()
    expect(await page.evaluate(() => (window as unknown as { placementEffects: unknown }).placementEffects))
      .toEqual({ writes: 0, evaluations: 0 })
  })

  test(`plan band frozen public CSS equivalent shell ${surface}/${theme}`, async ({ page, context }, info) => {
    test.skip(info.project.name !== 'new')
    const source = readFileSync('D:/AI/GPT6/EVE-FitLab/loadout-manager.js', 'utf8')
    expect(createHash('sha256').update(source).digest('hex'))
      .toBe('f5c6f7dd32238bf6b475402fc299c3490873e80bc53bd881c35fd01eacbc81e2')
    const shell = source.match(/host\.innerHTML='([^\n]*)';/u)?.[1]
    expect(shell).toBeTruthy()
    const css = readFileSync('D:/AI/GPT6/EVE-FitLab/style.css', 'utf8')
    const root = await prepare(page, surface, theme)
    const old = await context.newPage()
    try {
      // Exact public static shell + CSS, with synthetic rows only. No old manager,
      // resize handlers, storage, Host, or personal services execute. Remote
      // resources are blocked. Absolute frame size comes from each current
      // surface, NOT the historical observation or a frozen screenshot golden.
      await old.route('**/*', route => route.abort())
      await old.setContent(shell!)
      await old.evaluate(({ css, theme, plans }) => {
        const style = document.createElement('style'); style.textContent = css; document.head.append(style)
        document.body.classList.toggle('light', theme === 'light')
        const list = document.querySelector('.plan-list')!
        for (const plan of plans) {
          const row = document.createElement('button'); row.className = 'plan-entry'
          const name = document.createElement('span'); name.textContent = plan.name
          row.append(name); list.append(row)
        }
      }, { css, theme, plans })
      for (const viewport of viewports.filter(value => value.width > 500)) {
        await page.setViewportSize(viewport); await old.setViewportSize(viewport)
        const current = await measure(root)
        await old.locator('.plan-workspace').evaluate((node, frame) => {
          Object.assign((node as HTMLElement).style, { width: `${frame.width}px`, height: `${frame.height}px` })
        }, current.root)
        const frozen = await measure(old.locator('.plan-workspace'), true)
        relationship(current, false); relationship(frozen, false)
        expect(current.structural).toEqual(frozen.structural)
        expect(current.body.height).toBeCloseTo(frozen.body.height, 0)
        expect(current.browser.width).toBeCloseTo(frozen.browser.width, 0)
        expect(current.row.height).toBeCloseTo(frozen.row.height, 0)
        expect(current.search.height).toBeCloseTo(frozen.search.height, 0)
        expect(current.background).toBe(frozen.background)
        expect(current.borderColor).toBe(frozen.borderColor)
        expect(current.searchColor).toBe(frozen.searchColor)
        // Unsupported old header controls are present in the static shell.
        // Total header height/list capacity and narrow stacked fallback are
        // deliberately not claimed identical to that old application's runtime.
      }
    } finally { await old.close() }
  })
}
