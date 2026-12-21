import { expect, test, type Page } from '@playwright/test'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { catalogs } from '../../src/lib/i18n/keyed/messages'
import type { ImageOptions } from '../../src/lib/share/image'

test.beforeEach(async ({}, info) => {
  test.skip(info.project.name !== 'new', 'New GUI regression only')
})

for (const locale of Object.keys(languages) as Language[]) {
  for (const theme of ['dark', 'light']) {
    test(`share image controls and unavailable state: ${locale}/${theme}`, async ({ page }) => {
      await page.addInitScript(({ locale, theme }) => {
        localStorage.setItem('fitlab-language', locale)
        localStorage.setItem('fitlab.theme', theme)
      }, { locale, theme })
      await page.goto('/#library')
      await page.locator('.library-row').click()
      const text = catalogs[locale], opener = page.locator('#export-fit'), menu = page.locator('#fit-export-menu')
      await opener.click()
      await expect(opener).toHaveAttribute('aria-expanded', 'true')
      await expect(menu.getByRole('menuitem')).toHaveText([text['shareImage.text'], text['shareImage.image']])
      await expect(menu.getByRole('menuitem').first()).toBeFocused()
      await page.keyboard.press('ArrowUp')
      await expect(page.locator('#export-image')).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(opener).toBeFocused()
      await expect(opener).toHaveAttribute('aria-expanded', 'false')
      await opener.press('Enter')
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Enter')
      const dialog = page.getByRole('dialog', { name: text['shareImage.title'], exact: true })
      await expect(dialog).toBeVisible()
      await expect(menu).not.toBeVisible()
      await expect(opener).toHaveAttribute('aria-expanded', 'false')
      const select = dialog.getByRole('combobox')
      await expect(select).toHaveValue(locale)
      await expect(select.locator('option')).toHaveText(Object.values(languages))
      for (const box of [text['shareImage.details'], text['shareImage.cargo'], text['shareImage.notes']]) {
        await expect(dialog.getByRole('checkbox', { name: box, exact: true })).toBeChecked()
      }
      await select.selectOption(locale === 'en' ? 'fr' : 'en')
      await expect(page.locator('html')).toHaveAttribute('lang', locale)
      await expect(dialog.getByRole('status')).toHaveText(text['shareImage.unavailable'])
      await expect(dialog.getByRole('button', { name: text['shareImage.save'] })).toBeDisabled()
      await expect(dialog.getByRole('button', { name: text['shareImage.copy'] })).toBeDisabled()
      expect(await dialog.evaluate(node => {
        const style = getComputedStyle(node)
        return [style.width, style.display, style.flexDirection, node.scrollWidth <= node.clientWidth,
          getComputedStyle(node.querySelector('.share-preview')!).overflow]
      })).toEqual(['760px', 'flex', 'column', true, 'auto'])
      await page.mouse.click(4, 4)
      await expect(dialog).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(opener).toBeFocused()
    })
  }
}

test('pending calculation cannot replace a reopened dialog or survive navigation', async ({ page }) => {
  await page.goto('/#library')
  const row = page.locator('.library-row')
  await row.press('Shift+F10')
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    const pending: (() => void)[] = []
    workbench.engineClient.evaluateFit = () => new Promise((_resolve, reject) => pending.push(() => reject(new Error('private detail'))))
    Object.assign(window, { pending })
  })
  const dialog = page.locator('.share-image-dialog'), status = dialog.getByRole('status')
  await page.locator('.library-row-menu [role=menuitem]').click()
  await expect(status).toHaveText(catalogs['zh-CN']['shareImage.calculating'])
  await page.keyboard.press('Escape')
  await expect(row).toBeFocused()
  await row.click({ button: 'right' })
  await page.locator('.library-row-menu [role=menuitem]').click()
  await expect(status).toHaveText(catalogs['zh-CN']['shareImage.calculating'])
  const reject = () => page.evaluate(() => (window as unknown as { pending: (() => void)[] }).pending.shift()!())
  await reject()
  await expect(status).toHaveText(catalogs['zh-CN']['shareImage.calculating'])
  await reject()
  await expect(status).toHaveText(catalogs['zh-CN']['shareImage.calculationFailed'])
  await page.keyboard.press('Escape')
  await row.press('ContextMenu')
  await page.locator('.library-row-menu [role=menuitem]').click()
  await expect(dialog).toBeVisible()
  await page.evaluate(() => { location.hash = '#characters' })
  await expect(dialog).toHaveCount(0)
  await reject()
  await expect(dialog).toHaveCount(0)
})

// A synthetic local canvas exercises delivery/ownership only. It is not a Host
// result, portable encoder, or evidence of real generated-image fidelity.
type Harness = { draws: ImageOptions[]; finish: ((height: number) => void)[]; revoked: string[];
  handoffs: string[]; rejectCopy?: () => void }
async function canvasFixture(page: Page, clipboard: boolean) {
  await page.goto('/#library')
  await page.locator('.library-row').focus()
  await page.evaluate(async clipboard => {
    const path = '/src/lib/share/image.svelte.ts', { shareImage } = await import(/* @vite-ignore */ path)
    const fixture = window as unknown as Harness
    fixture.draws = []; fixture.finish = []; fixture.revoked = []; fixture.handoffs = []
    const revoke = URL.revokeObjectURL.bind(URL)
    URL.revokeObjectURL = url => { fixture.revoked.push(url); revoke(url) }
    HTMLAnchorElement.prototype.click = function () { fixture.handoffs.push(this.download) }
    Object.defineProperty(navigator, 'clipboard', { value: clipboard ? {
      write: () => new Promise((_resolve, reject) => { fixture.rejectCopy = () => reject(new Error('denied')) }),
    } : undefined })
    shareImage.current = {
      name: 'Test/fit', owns: () => true,
      prepare: async () => (options: ImageOptions) => new Promise(resolve => {
        fixture.draws.push(options)
        fixture.finish.push(height => {
          const canvas = document.createElement('canvas')
          canvas.width = 1080; canvas.height = height || 10
          if (!height) canvas.toBlob = callback => callback(null)
          resolve({ canvas, missingIcons: 2 })
        })
      }),
    }
  }, clipboard)
  const dialog = page.locator('.share-image-dialog')
  const finish = async (index: number, height: number) => {
    await expect.poll(() => page.evaluate(() => (window as unknown as Harness).draws.length)).toBeGreaterThan(index)
    await page.evaluate(([index, height]) => (window as unknown as Harness).finish[index!]!(height!), [index, height])
  }
  return { dialog, finish, preview: dialog.locator('img'), copy: dialog.locator('.share-actions button').first(),
    save: dialog.locator('.share-actions button').last(), status: dialog.getByRole('status') }
}

test('newest render owns delivery, errors retain preview, denied and late copy preserve fallback', async ({ page }) => {
  const { dialog, finish, preview, save, copy, status } = await canvasFixture(page, true)
  await expect(save).toBeDisabled()
  await dialog.getByRole('combobox').selectOption('de')
  await finish(1, 1200)
  await expect(save).toBeEnabled()
  await expect(status).toContainText('缺失图标：2')
  const scroller = dialog.locator('.share-preview')
  await expect.poll(() => scroller.evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true)
  await scroller.evaluate(node => { node.scrollTop = node.scrollHeight })
  expect(await scroller.evaluate(node => node.scrollTop)).toBeGreaterThan(0)
  const url = (await preview.getAttribute('src'))!
  await finish(0, 10)
  await expect(preview).toHaveAttribute('src', url)
  await copy.click()
  await page.evaluate(() => (window as unknown as Harness).rejectCopy!())
  await expect(status).toHaveText(catalogs['zh-CN']['shareImage.fallback'])
  await save.click()
  expect(await page.evaluate(() => (window as unknown as Harness).handoffs)).toEqual(['Test_fit.png'])
  await copy.click()
  const boxes = dialog.getByRole('checkbox')
  await boxes.nth(0).uncheck()
  await expect(save).toBeDisabled()
  await expect(copy).toBeDisabled()
  await finish(2, 30001)
  await expect(status).toHaveText(catalogs['zh-CN']['shareImage.tooTall'])
  await page.evaluate(() => (window as unknown as Harness).rejectCopy!())
  await expect(status).toHaveText(catalogs['zh-CN']['shareImage.tooTall'])
  await boxes.nth(1).uncheck()
  await finish(3, 0)
  await expect(status).toHaveText(catalogs['zh-CN']['shareImage.failed'])
  await expect(preview).toHaveAttribute('src', url)
  await expect(save).toBeDisabled()
  await boxes.nth(2).uncheck()
  await finish(4, 100)
  await expect(save).toBeEnabled()
  expect(await page.evaluate(() => (window as unknown as Harness).draws.at(-1)))
    .toEqual({ language: 'de', details: false, cargo: false, notes: false })
  const next = (await preview.getAttribute('src'))!
  expect(next).not.toBe(url)
  await copy.click()
  await boxes.nth(2).check()
  await expect(save).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.library-row')).toBeFocused()
  await page.locator('#import-fit-image').click()
  const input = page.locator('.share-dialog[open] textarea')
  await expect(input).toBeFocused()
  await finish(5, 400)
  await page.evaluate(() => (window as unknown as Harness).rejectCopy!())
  await expect(input).toBeFocused()
  await expect(dialog).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as Harness).revoked)).toEqual([url, next])
})

test('clipboard unavailable leaves PNG delivery enabled', async ({ page }) => {
  const { finish, copy, save, status } = await canvasFixture(page, false)
  await finish(0, 100)
  await expect(save).toBeEnabled()
  await expect(copy).toBeDisabled()
  await expect(status).toContainText(catalogs['zh-CN']['shareImage.fallback'])
})
