import { expect, test, type Page } from '@playwright/test'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { t } from '../../src/lib/i18n/keyed/messages'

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
    await page.setViewportSize(size)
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
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.locator('.slot[data-rack="high"][data-index="0"] .module').press('Shift+F10')
  await expect(menu).not.toHaveClass(/rack-menu/)
  await expect(menu.locator('.menu-title')).toHaveCount(0)
  await expect(menu).toHaveCSS('padding', '6px')
})
