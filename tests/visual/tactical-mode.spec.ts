import { expect, test, type Page } from '@playwright/test'
import { t } from '../../src/lib/i18n/keyed/messages'

type Locale = 'zh-CN' | 'en'
type Fixture = { fixtureChoice?: number | null }

async function connect(page: Page, locale: Locale, theme: string, defer = false) {
  await page.addInitScript(({ locale, theme }) => {
    localStorage.setItem('fitlab-language', locale)
    localStorage.setItem('fitlab.theme', theme)
  }, { locale, theme })
  await page.goto('/#library')
  await page.locator('.library-row').click()
  await expect(page.locator('#slots .slot').first()).toBeVisible()
  await expect(page.locator('.tactical-mode-row')).toHaveCount(0)
  await page.evaluate(async defer => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    // Synthetic renderer authority only. Deliberately no Host, stats or disk writes.
    const evaluated: (number | null | undefined)[] = []
    workbench.engineClient = { async evaluateFit(input: Fixture) {
      evaluated.push(input.fixtureChoice)
      return { items: {}, stats: {}, issues: [] }
    } }
    const editor = {
      engine: workbench.engineClient, catalog: workbench.catalogClient, evaluated,
      admission: [] as boolean[], release: (_approved: boolean) => {},
      discover: async (hullTypeId: number) => ({ hullTypeId, candidates: [
        { typeId: 43, labels: { en: 'Precision', 'zh-CN': '精确模式' }, icon: 'precision' },
        { typeId: 97, labels: { en: 'Defense', 'zh-CN': '防御模式' }, icon: 'defense' },
        { typeId: 21, labels: { en: 'Propulsion', 'zh-CN': '推进模式' }, icon: 'propulsion' },
      ] }),
      read: (input: Fixture) => input.fixtureChoice,
      write(input: Fixture, value: number | null | undefined) {
        if (value === undefined) delete input.fixtureChoice
        else input.fixtureChoice = value
      },
      async admit() {
        editor.admission.push(!document.querySelector('#tactical-mode-menu:popover-open'))
        if (!defer) return true
        return new Promise<boolean>(resolve => { editor.release = resolve })
      },
    }
    workbench.modeEditor = editor
  }, defer)
  const trigger = page.locator('#tactical-mode-select'), menu = page.locator('body > #tactical-mode-menu')
  await expect(trigger).toBeVisible()
  return { trigger, menu, options: menu.getByRole('option') }
}

async function state(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const { admission, evaluated } = workbench.modeEditor
    return { admission, evaluated, dirty: workbench.dirty, history: workbench.past.length }
  })
}

test.beforeEach(({}, info) => test.skip(info.project.name !== 'new', 'Synthetic renderer adapter'))

for (const [locale, theme] of [['zh-CN', 'dark'], ['en', 'light']] as const) {
  test(`static hull mode listbox and owned choice: ${locale}, ${theme}`, async ({ page }) => {
    const { trigger, menu, options } = await connect(page, locale, theme)
    const row = page.locator('#slots > .tactical-mode-row:first-child')
    await expect(row).toHaveCSS('gap', '12px')
    await expect(row).toHaveCSS('padding', '10px 12px')
    await expect(row.locator('small')).toHaveText(t(locale, 'slots.modeStatic'))
    await expect(row.locator('small')).toHaveAttribute('title', t(locale, 'slots.modeHint'))
    await expect(trigger).toHaveAccessibleName(t(locale, 'slots.modeLabel'))
    await expect(trigger).toHaveCSS('font-size', '12px')
    await expect(trigger).toHaveCSS('padding', '6px 10px')
    await expect(trigger.locator('svg')).toHaveCSS('width', '17px')
    await expect(trigger).toHaveAttribute('aria-expanded', 'false')
    await trigger.click()
    await expect(menu).toHaveRole('listbox')
    await expect(menu).toHaveAccessibleName(t(locale, 'slots.modeList'))
    await expect(menu).toHaveCSS('background-color', theme === 'dark' ? 'rgb(17, 26, 34)' : 'rgb(241, 245, 246)')
    await expect(menu).toHaveCSS('padding', '4px')
    await expect(trigger).toHaveAttribute('aria-controls', 'tactical-mode-menu')
    await expect(trigger).toHaveAttribute('aria-expanded', 'true')
    await expect(options).toHaveCount(4)
    await expect(options.first()).toBeFocused()
    await expect(options.first()).toHaveAttribute('aria-selected', 'true')
    await expect(options.first().locator('.mode-check')).toHaveText('✓')
    await expect(options.nth(1).locator('circle')).toHaveCount(2)
    await expect(options.nth(1)).toHaveCSS('padding', '9px 10px')
    await expect(options.nth(1)).toHaveAccessibleName(locale === 'en' ? 'Precision' : '精确模式')
    await page.keyboard.press('ArrowUp')
    await expect(options.last()).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(options.first()).toBeFocused()
    await page.keyboard.press('End')
    await expect(options.last()).toBeFocused()
    await page.keyboard.press('Home')
    await expect(options.first()).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(menu).toHaveCount(0)
    await expect(trigger).toBeFocused()
    await expect(trigger.locator('circle')).toHaveCount(2)
    await expect.poll(async () => (await state(page)).evaluated.at(-1)).toBe(43)
    const changed = await state(page)
    expect(changed).toMatchObject({ admission: [true], dirty: true, history: 1 })
    await trigger.press('Space')
    await expect(options.nth(1)).toBeFocused()
    await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('Space')
    await expect(trigger).toBeFocused()
    expect(await state(page)).toEqual(changed)
    await trigger.press('ArrowUp')
    await options.first().click()
    await expect(trigger).toBeFocused()
    await expect(trigger).toContainText(t(locale, 'slots.modePlaceholder'))
    await expect.poll(async () => (await state(page)).history).toBe(2)
  })
}

test('native dismissal, scroll ownership, resize, keyboard cancellation and rapid reopen', async ({ page }) => {
  const { trigger, menu } = await connect(page, 'en', 'dark')
  const before = await state(page)
  await trigger.press('ArrowDown')
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await trigger.press('Enter')
  await page.keyboard.press('Tab')
  await expect(menu).toHaveCount(0)
  await trigger.click()
  await page.locator('.tactical-mode-label').click()
  await expect(menu).toHaveCount(0)
  await trigger.click()
  await menu.dispatchEvent('scroll')
  await expect(menu).toBeVisible()
  await page.locator('section.fitting').evaluate(el => { el.scrollTop = 12 })
  await expect(menu).toHaveCount(0)
  await trigger.click()
  await page.setViewportSize({ width: 1080, height: 900 })
  await expect(menu).toHaveCount(0)
  await expect(page.locator('.tactical-mode-row')).toHaveCSS('flex-wrap', 'wrap')
  await expect(page.locator('.tactical-mode-row')).toHaveCSS('gap', '8px')
  await trigger.click()
  await menu.evaluate(el => (el as HTMLElement).hidePopover())
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await trigger.press('ArrowUp')
  await page.keyboard.press('Escape')
  await trigger.press('ArrowDown')
  await expect(menu).toBeVisible()
  expect(await state(page)).toEqual(before)
  await page.evaluate(() => { location.hash = '#library' })
  await expect(menu).toHaveCount(0)
})

for (const lost of ['route', 'opener', 'reopen']) {
  test(`retire pending mode admission on loss of ${lost}`, async ({ page }) => {
    const { trigger, options } = await connect(page, 'en', 'dark', true)
    await trigger.click()
    await options.last().click()
    await expect.poll(async () => (await state(page)).admission).toEqual([true])
    if (lost === 'opener') await trigger.evaluate(el => el.remove())
    if (lost === 'route') await page.evaluate(() => { location.hash = '#library' })
    if (lost === 'reopen') await trigger.click()
    await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts'
      const { workbench } = await import(/* @vite-ignore */ path)
      workbench.modeEditor.release(true)
      await new Promise(requestAnimationFrame)
    })
    expect(await state(page)).toMatchObject({ dirty: false, history: 0 })
  })
}
