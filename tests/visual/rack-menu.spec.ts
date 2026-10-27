import { writeFile } from 'node:fs/promises'
import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { t } from '../../src/lib/i18n/keyed/messages'

async function resizeViewport(page: Page, size: { width: number; height: number }) {
  const previous = page.viewportSize()
  if (previous?.width === size.width && previous.height === size.height) return
  // Geometry acknowledgement can precede native window.resize delivery. Arm
  // first and cross that event/render before opening a menu that resize closes.
  const boundary = await page.evaluateHandle(() => ({
    delivered: new Promise<{ width: number; height: number; trusted: boolean }>(resolve => {
      window.addEventListener('resize', event => {
        requestAnimationFrame(() => resolve({ width: innerWidth, height: innerHeight, trusted: event.isTrusted }))
      }, { once: true })
    }),
  }))
  try {
    await page.setViewportSize(size)
    expect(await boundary.evaluate(async state => state.delivered)).toEqual({ ...size, trusted: true })
  } finally {
    await boundary.dispose()
  }
}

type ResizeControl = {
  hold: boolean
  queued: (() => void)[]
  events: { phase: string; trusted: boolean; width: number; height: number; rackMenu: boolean }[]
}
async function controlResizeDelivery(page: Page) {
  await page.addInitScript(() => {
    // Delay listener delivery, not viewport geometry or animation. The retained
    // Event is Chromium's real trusted resize, not a dispatched synthetic event.
    const state: ResizeControl = { hold: false, queued: [], events: [] }
    ;(window as unknown as { rackResize: ResizeControl }).rackResize = state
    const add = window.addEventListener.bind(window), remove = window.removeEventListener.bind(window)
    const wrappers = new WeakMap<object, EventListener>()
    window.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) => {
      if (!listener) return
      if (type !== 'resize') return add(type, listener, options)
      const wrapped: EventListener = event => {
        const record = (phase: string) => state.events.push({ phase, trusted: event.isTrusted,
          width: innerWidth, height: innerHeight, rackMenu: !!document.querySelector('.fitting-menu.rack-menu') })
        const deliver = () => {
          record('delivered')
          if (typeof listener === 'function') listener.call(window, event)
          else listener.handleEvent(event)
        }
        if (state.hold) { record('queued'); state.queued.push(deliver) }
        else deliver()
      }
      wrappers.set(listener, wrapped); add(type, wrapped, options)
    }) as typeof window.addEventListener
    window.removeEventListener = ((type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions) => {
      if (listener) remove(type, type === 'resize' ? wrappers.get(listener) ?? listener : listener, options)
    }) as typeof window.removeEventListener
  })
}
const holdResize = (page: Page) => page.evaluate(() => {
  const state = (window as unknown as { rackResize: ResizeControl }).rackResize
  state.events = []; state.hold = true
})
const releaseResize = (page: Page) => page.evaluate(() => {
  const state = (window as unknown as { rackResize: ResizeControl }).rackResize
  state.hold = false; state.queued.splice(0).forEach(deliver => deliver())
})
const resizeTrace = (page: Page) => page.evaluate(() => (window as unknown as { rackResize: ResizeControl }).rackResize.events)
const pendingResize = (page: Page) => page.evaluate(() => (window as unknown as { rackResize: ResizeControl }).rackResize.queued.length)
async function retainResizeTrace(page: Page, info: TestInfo, name: string) {
  const path = info.outputPath(`${name}.json`)
  const trace = await resizeTrace(page)
  await writeFile(path, JSON.stringify(trace, null, 2), { flag: 'wx' })
  await info.attach(name, { path, contentType: 'application/json' })
  console.info(name, JSON.stringify(trace))
}

async function connectRack(page: Page) {
  await page.goto('/#library')
  await page.locator('.library-row').click()
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    // Explicit synthetic capability declarations, never represented as Host results.
    workbench.catalogClient = { ...workbench.catalogClient,
      layout: async () => ({ status: 'available', value: { source: 'engine', racks: { high: 3, med: 3, low: 4, rig: 3, sub: 0 } } }),
      states: async () => ({ status: 'available', value: ['offline', 'online', 'active', 'overload'] }),
      charges: async () => ({ status: 'available', value: [99] }) }
    workbench.fitting.input.modules = [
      { rack: 'high', index: 0, typeId: 42, state: 'active', chargeTypeId: 99 },
      { rack: 'high', index: 1, typeId: 43, state: 'offline', chargeTypeId: 99 },
      { rack: 'high', index: 2, typeId: 44, state: 'online' },
    ]
  })
}

for (const locale of Object.keys(languages) as Language[]) for (const theme of ['dark', 'light']) {
  test(`rack shell, icons, action copy and keyboard navigation (${locale}, ${theme})`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Current GUI only')
    await page.addInitScript(({ locale, theme }) => {
      localStorage.setItem('fitlab-language', locale)
      localStorage.setItem('fitlab.theme', theme)
    }, { locale, theme })
    await connectRack(page)
    expect(await page.locator('html').evaluate(root => root.classList.contains('light'))).toBe(theme === 'light')
    const trigger = page.getByRole('button', { name: t(locale, 'slots.rackActions', { rack: t(locale, 'slots.high') }) })
    await trigger.dispatchEvent('click', { clientX: 420, clientY: 300 })
    const menu = page.getByRole('menu'), buttons = menu.getByRole('menuitem')
    await expect(buttons.first()).toBeEnabled()
    await expect(menu.locator('.menu-title')).toHaveText(t(locale, 'slots.rackTitle', { rack: t(locale, 'slots.high') }))
    await expect(buttons).toHaveText([
      t(locale, 'slots.rackEnable'), t(locale, 'slots.rackDisable'), t(locale, 'slots.offline'),
      t(locale, 'slots.overload'), t(locale, 'slots.removeRack'), t(locale, 'slots.removeAmmo'),
    ])
    // Active old app.js:354-364,756-765 and full public style.css:2,19,170,793-794.
    await expect(menu).toHaveCSS('width', '250px')
    await expect(menu).toHaveCSS('padding', '5px')
    await expect(menu).toHaveCSS('border-color', 'rgb(82, 114, 126)')
    await expect(menu).toHaveCSS('box-shadow', 'rgba(0, 0, 0, 0.533) 0px 14px 50px 0px')
    await expect(menu).toHaveCSS('max-height', '884px')
    await expect(menu).toHaveCSS('overflow-y', 'auto')
    await expect(menu).toHaveCSS('z-index', '100')
    await expect(menu).toHaveCSS('background-color', theme === 'dark' ? 'rgb(17, 26, 34)' : 'rgb(241, 245, 246)')
    await expect(menu.locator('.menu-title')).toHaveCSS('font-size', '11px')
    await expect(menu.locator('.menu-title')).toHaveCSS('padding', '7px 9px 10px')
    await expect(menu.locator('.menu-action-icon')).toHaveCount(6)
    for (const button of await buttons.all()) {
      await expect(button).toHaveCSS('font-size', '12px')
      await expect(button).toHaveCSS('padding', '9px')
      await expect(button).toHaveCSS('display', 'flex')
      await expect(button).toHaveCSS('gap', '10px')
      await expect(button.locator('svg')).toHaveCSS('width', '16px')
      await expect(button.locator('svg')).toHaveCSS('height', '16px')
      await expect(button.locator('svg')).toHaveAttribute('aria-hidden', 'true')
    }
    await expect(buttons.nth(3)).toHaveCSS('color', 'rgb(242, 160, 75)')
    await expect(buttons.first()).toBeFocused()
    await expect(buttons.first()).toHaveCSS('background-color', theme === 'dark' ? 'rgb(21, 33, 43)' : 'rgb(227, 235, 238)')
    if (locale === 'zh-CN') {
      await expect(menu).toHaveCSS('height', '266.5px')
      await expect(buttons.first()).toHaveCSS('height', '36px')
    }
    await page.keyboard.press('ArrowUp'); await expect(buttons.last()).toBeFocused()
    await page.keyboard.press('ArrowDown'); await expect(buttons.first()).toBeFocused()
    await page.keyboard.press('End'); await expect(buttons.last()).toBeFocused()
    await page.keyboard.press('Home'); await expect(buttons.first()).toBeFocused()
    await page.keyboard.press('Escape'); await expect(trigger).toBeFocused()
  })
}

test('rack menu clamps to eight-pixel edges and scrolls without affecting other menu shells', async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'Current GUI only')
  await connectRack(page)
  const trigger = page.getByRole('button', { name: '高槽批量操作' }), menu = page.getByRole('menu')
  for (const size of [{ width: 1440, height: 900 }, { width: 230, height: 220 }]) {
    await resizeViewport(page, size)
    await trigger.dispatchEvent('click', { clientX: size.width - 1, clientY: size.height - 1 })
    await menu.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)))
    const rect = (await menu.boundingBox())!
    expect(rect.x).toBeGreaterThanOrEqual(8); expect(rect.y).toBeGreaterThanOrEqual(8)
    expect(rect.x + rect.width).toBeLessThanOrEqual(size.width - 8)
    expect(rect.y + rect.height).toBeLessThanOrEqual(size.height - 8)
    if (size.height === 220) {
      expect(await menu.evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true)
      await page.keyboard.press('End'); await expect(menu.getByRole('menuitem').last()).toBeFocused()
    }
    await page.keyboard.press('Escape')
    await trigger.dispatchEvent('click', { clientX: 1, clientY: 1 })
    await menu.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)))
    expect((await menu.boundingBox())!.x).toBe(8); expect((await menu.boundingBox())!.y).toBe(8)
    await page.keyboard.press('Escape')
  }
  await resizeViewport(page, { width: 1440, height: 900 })
  await page.locator('.slot[data-rack="high"][data-index="0"] .module').press('Shift+F10')
  await expect(menu).not.toHaveClass(/rack-menu/)
  await expect(menu.locator('.menu-title')).toHaveCount(0)
  await expect(menu).toHaveCSS('padding', '6px')
})

test('held native resize dismisses an already animated rack menu on delivery', async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'Current GUI only')
  await controlResizeDelivery(page); await connectRack(page); await holdResize(page)
  try {
    await page.setViewportSize({ width: 230, height: 220 })
    await expect.poll(() => pendingResize(page)).toBeGreaterThan(0)
    expect(await resizeTrace(page)).toContainEqual({ phase: 'queued', trusted: true, width: 230, height: 220, rackMenu: false })
    await page.getByRole('button', { name: '高槽批量操作' }).dispatchEvent('click', { clientX: 229, clientY: 219 })
    const menu = page.getByRole('menu')
    await expect(menu).toBeVisible()
    await menu.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)))
    await expect(menu).toHaveCSS('transform', 'none')
    await expect(menu).toBeVisible()
    await releaseResize(page)
    await expect(menu).toHaveCount(0)
    expect(await resizeTrace(page)).toContainEqual({ phase: 'delivered', trusted: true, width: 230, height: 220, rackMenu: true })
  } finally {
    await releaseResize(page)
    await retainResizeTrace(page, info, 'native-resize-dismissal')
  }
})

test('rack viewport setup cannot open a menu before delayed native resize delivery', async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'Current GUI only')
  await controlResizeDelivery(page); await connectRack(page); await holdResize(page)
  const setViewportSize = page.setViewportSize.bind(page)
  let acknowledged!: () => void
  const acknowledgement = new Promise<void>(resolve => { acknowledged = resolve })
  page.setViewportSize = async size => { await setViewportSize(size); acknowledged() }
  let crossed = false
  const opening = resizeViewport(page, { width: 230, height: 220 }).then(async () => {
    crossed = true
    await page.getByRole('button', { name: '高槽批量操作' }).dispatchEvent('click', { clientX: 229, clientY: 219 })
  })
  try {
    await acknowledgement
    await expect.poll(() => pendingResize(page)).toBeGreaterThan(0)
    // Acknowledged geometry alone is not delivery. This assertion is red with
    // the original setViewportSize-only setup, without relying on a race/sleep.
    expect(crossed).toBe(false)
    await releaseResize(page); await opening
    expect(await resizeTrace(page)).toContainEqual({ phase: 'delivered', trusted: true, width: 230, height: 220, rackMenu: false })
    const menu = page.getByRole('menu')
    await expect(menu).toBeVisible()
    await menu.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)))
    await expect(menu).toHaveCSS('transform', 'none')
    await page.keyboard.press('End'); await expect(menu.getByRole('menuitem').last()).toBeFocused()
    // The boundary must not remove the product's real resize dismissal.
    await resizeViewport(page, { width: 240, height: 230 })
    await expect(menu).toHaveCount(0)
    expect((await resizeTrace(page)).filter(event => event.phase === 'delivered').every(event => event.trusted)).toBe(true)
  } finally {
    await releaseResize(page); await opening
    page.setViewportSize = setViewportSize
    await retainResizeTrace(page, info, 'native-resize-boundary')
  }
})
