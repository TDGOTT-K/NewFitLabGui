import { expect, test, type Locator, type Page } from '@playwright/test'
import fixture from '../../reference/fixture.json' with { type: 'json' }
import { t } from '../../src/lib/i18n/keyed/messages'

const key = 'newfitlab.gui.workbench-widths.v1'
const workspace = (page: Page) => page.locator('#editor-page .workspace')
const saved = (page: Page) => page.evaluate(key => localStorage.getItem(key), key)
const viewport = (page: Page, width: number) => page.setViewportSize({ width, height: 900 })

test.beforeEach(({}, info) => test.skip(info.project.name !== 'new', 'New fitting-workbench interactions only'))

async function open(page: Page, theme: 'dark' | 'light' = 'dark') {
  await page.addInitScript(({ theme, hullTypeId }) => {
    const fit = { id: 'personal-12345678-1234-1234-1234-123456789abc', name: 'Synthetic columns',
      notes: '', tags: [], characterName: '', request: { schemaVersion: 'fit-eval-v1', hullTypeId,
        modules: [], drones: [], cargo: null, implants: [], boosters: [], skills: { defaultLevel: 0, levels: {} } } }
    const writes: string[] = []
    const library = { version: 1, fits: [fit], selectedId: fit.id }
    const list = async () => ({ ok: true, library: structuredClone(library) })
    Object.assign(window, { columnWrites: writes, fitlabPersonalFits: {
      list, select: async () => { writes.push('select'); return list() },
      save: async () => { writes.push('save'); return list() },
      delete: async () => { writes.push('delete'); return list() },
    } })
    localStorage.setItem('fitlab.theme', theme)
    localStorage.setItem('fitlab-language', 'zh-CN')
  }, { theme, hullTypeId: fixture.fits[0]!.shipId })
  await page.goto('/#library', { waitUntil: 'domcontentloaded' })
  const left = workspace(page).getByRole('separator', { name: t('zh-CN', 'workbench.resizeBrowser') })
  const right = workspace(page).getByRole('separator', { name: t('zh-CN', 'workbench.resizeInspector') })
  await expect(left).toBeVisible()
  await expect(right).toBeVisible()
  return { left, right }
}

async function sizes(page: Page, left: number, right: number) {
  const root = workspace(page)
  await expect.poll(() => root.evaluate(element =>
    ['.browser', '.inspector'].map(name => element.querySelector<HTMLElement>(name)!.offsetWidth)
  )).toEqual([left, right])
  expect(await root.evaluate(element => element.querySelector<HTMLElement>('.fitting')!.offsetWidth)).toBeGreaterThanOrEqual(300)
  await expect(root.getByRole('separator').first()).toHaveAttribute('aria-valuenow', String(left))
  await expect(root.getByRole('separator').last()).toHaveAttribute('aria-valuenow', String(right))
}

async function draft(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench: bench } = await import(/* @vite-ignore */ path)
    return JSON.stringify({ input: bench.snapshot(), past: bench.past, future: bench.future,
      revision: bench.revision, selected: bench.selectedTarget, dirty: bench.dirty,
      writes: (window as unknown as { columnWrites: string[] }).columnWrites,
      version: bench.computation.inputVersion, fixture: localStorage.getItem('newfitlab.gui.fixture-drafts.v1') })
  })
}

async function drag(page: Page, handle: Locator, delta: number) {
  const box = (await handle.boundingBox())!
  expect(box.width).toBe(9)
  expect(box.height).toBe(await workspace(page).evaluate(root => root.clientHeight))
  await page.mouse.move(box.x + 4.5, box.y + 50)
  await page.mouse.down()
  await page.mouse.move(box.x + 4.5 + delta, box.y + 50, { steps: 3 })
  await expect(handle).toHaveAttribute('tabindex', '0')
  await expect(page.locator('body')).toHaveCSS('user-select', 'none')
  expect(await handle.evaluate(el => getComputedStyle(el, '::before').boxShadow)).toContain('5px')
}

test('drag preserves unfinished title and tag edits until confirmed or cancelled', async ({ page }) => {
  const { left, right } = await open(page)
  const before = await draft(page)
  await page.locator('#rename-fit').click()
  const name = page.locator('.fit-name-input')
  await name.fill('Unconfirmed')
  await drag(page, left, 20)
  await page.mouse.up()
  await expect(name).toBeFocused()
  await expect(name).toHaveValue('Unconfirmed')
  expect(await draft(page)).toBe(before)
  await name.press('Escape')

  const tags = page.locator('#editor-page #fit-tags')
  await tags.locator('.add-fit-tag').click()
  const tag = tags.locator('.fit-tag-input')
  await tag.fill('Keep')
  await tag.press('Enter')
  await tags.locator('button.fit-tag').click()
  await tag.fill('')
  const tagged = await draft(page)
  await drag(page, right, -15)
  await page.mouse.up()
  await expect(tag).toBeFocused()
  await expect(tag).toHaveValue('')
  expect(await draft(page)).toBe(tagged)
  await tag.press('Escape')
  await expect(tags.locator('button.fit-tag')).toHaveText('Keep')
})

for (const theme of ['dark', 'light'] as const) {
  test(`both fitting splitters resize without editing the draft in ${theme}`, async ({ page }) => {
    const { left, right } = await open(page, theme)
    await page.locator('#rename-fit').click()
    await page.locator('.fit-name-input').fill('Unsaved fitting')
    await page.locator('.fit-name-input').press('Enter')
    const before = await draft(page)
    expect(JSON.parse(before).dirty).toBe(true)
    const total = await workspace(page).evaluate(element => element.clientWidth)
    await expect(left).toHaveAttribute('aria-orientation', 'vertical')
    await expect(right).toHaveAttribute('aria-valuemin', '200')
    await expect(left).toHaveAttribute('aria-valuemax', String(total - 300 - 260))
    await drag(page, left, 40)
    await sizes(page, 340, 260)
    expect(await saved(page)).toBeNull()
    await page.mouse.up()
    await expect(right).toHaveAttribute('aria-valuemax', String(total - 300 - 340))
    await left.press('Shift+ArrowLeft')
    await expect(left).toBeFocused()
    await sizes(page, 310, 260)
    await right.evaluate(handle => handle.addEventListener('pointerdown', event => {
      handle.dataset.testPointer = String((event as PointerEvent).pointerId)
    }, { once: true }))
    await drag(page, right, -60)
    await sizes(page, 310, 320)
    await right.evaluate(handle => handle.releasePointerCapture(Number(handle.dataset.testPointer)))
    await page.mouse.move(650, 450)
    await page.mouse.up()
    await expect(page.locator('body')).not.toHaveCSS('user-select', 'none')
    expect(JSON.parse((await saved(page))!)).toEqual({ left: 310, right: 320 })
    await right.press('ArrowRight')
    await sizes(page, 310, 310)
    const record = await saved(page)
    await viewport(page, 900)
    const width = await workspace(page).evaluate(root => root.clientWidth)
    const clamped = Math.round((width - 300) / 2)
    await sizes(page, clamped, clamped)
    expect(await saved(page)).toBe(record)
    await viewport(page, 1440)
    await sizes(page, 310, 310)
    expect(await draft(page)).toBe(before)
    await page.locator('#fit-library').click()
    await expect(workspace(page)).toHaveCount(0)
    await page.goBack()
    await sizes(page, 310, 310)
    await right.dblclick()
    await sizes(page, 300, 260)
    expect(await saved(page)).toBeNull()
    expect(await draft(page)).toBe(before)
  })
}

test('breakpoints, container limits and persisted fitting widths survive remounts', async ({ page }) => {
  const { left, right } = await open(page)
  await viewport(page, 1101)
  await sizes(page, 300, 260)
  await viewport(page, 1100)
  await sizes(page, 260, 220)
  await viewport(page, 821)
  await sizes(page, 260, 220)
  await viewport(page, 820)
  await expect(workspace(page).getByRole('separator')).toHaveCount(0)
  expect(await workspace(page).evaluate(e => e.style.gridTemplateColumns)).toBe('')
  await viewport(page, 1440)
  await workspace(page).evaluate(element => { element.style.width = '701px' })
  await expect(left).toBeHidden()
  await workspace(page).evaluate(element => { element.style.width = '702px' })
  await sizes(page, 200, 200)
  await right.press('Shift+ArrowLeft')
  await sizes(page, 200, 200)
  await workspace(page).evaluate(element => { element.style.width = '' })
  await left.dblclick()
  await sizes(page, 300, 260)
  await left.press('ArrowRight')
  await right.press('Shift+ArrowLeft')
  await page.reload({ waitUntil: 'domcontentloaded' })
  await sizes(page, 310, 290)
  await drag(page, left, -20)
  await page.evaluate(() => { location.hash = '#library' })
  await expect(workspace(page)).toHaveCount(0)
  await page.mouse.up()
  await expect(page.locator('body')).not.toHaveCSS('user-select', 'none')
  await page.goBack()
  await sizes(page, 290, 290)
})

test('broken or denied storage never blocks interactive resizing or overwrites unrelated entries', async ({ page }) => {
  await page.addInitScript(key => {
    localStorage.setItem(key, '{broken')
    localStorage.setItem('unrelated', 'keep')
    const write = Storage.prototype.setItem, remove = Storage.prototype.removeItem
    Storage.prototype.setItem = function (name, value) {
      if (name === key) throw new DOMException('Quota', 'QuotaExceededError')
      write.call(this, name, value)
    }
    Storage.prototype.removeItem = function (name) {
      if (name === key) throw new DOMException('Denied', 'SecurityError')
      remove.call(this, name)
    }
  }, key)
  const { left, right } = await open(page)
  await sizes(page, 300, 260)
  await right.press('ArrowLeft')
  await sizes(page, 300, 270)
  await left.dblclick()
  await sizes(page, 300, 260)
  expect(await saved(page)).toBe('{broken')
  expect(await page.evaluate(() => localStorage.getItem('unrelated'))).toBe('keep')
})

test('denied access falls back to responsive defaults', async ({ page }) => {
  await page.addInitScript(key => {
    const read = Storage.prototype.getItem
    Storage.prototype.getItem = function (name) {
      if (name === key) throw new DOMException('Denied', 'SecurityError')
      return read.call(this, name)
    }
  }, key)
  await viewport(page, 1080)
  const { left } = await open(page)
  await sizes(page, 260, 220)
  await left.press('ArrowLeft')
  await sizes(page, 250, 220)
})
