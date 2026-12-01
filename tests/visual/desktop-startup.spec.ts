import { expect, test, type Page } from '@playwright/test'
import { t } from '../../src/lib/i18n/keyed/messages'
import { holdStartupModule } from '../helpers/desktop-startup'

const splash = (page: Page) => page.locator('#desktop-startup')

async function stubWindow(page: Page, theme: 'dark' | 'light' = 'dark') {
  await page.addInitScript(theme => {
    localStorage.setItem('fitlab-language', 'en')
    localStorage.setItem('fitlab.theme', theme)
    Object.assign(window, { fitlabWindow: {
      minimize: () => { document.documentElement.dataset.mimickedWindowAction = 'minimize' },
      toggleMaximize: () => { document.documentElement.dataset.mimickedWindowAction = 'maximize' },
      close: () => { document.documentElement.dataset.mimickedWindowAction = 'close' },
    } })
  }, theme)
}

test.beforeEach(({}, info) => { test.skip(info.project.name !== 'new', 'Desktop startup renderer presentation') })

for (const theme of ['dark', 'light'] as const) {
  test(`shows truthful ${theme} desktop loading and hands off the same document and control focus`, async ({ page }) => {
    await stubWindow(page, theme)
    await page.setViewportSize(theme === 'dark' ? { width: 1440, height: 900 } : { width: 1024, height: 640 })
    if (theme === 'light') await page.emulateMedia({ reducedMotion: 'reduce' })
    const gate = await holdStartupModule(page)
    try {
      await page.goto('/desktop.html#library', { waitUntil: 'commit' })
      await expect(splash(page).getByRole('status')).toHaveText(t('en', 'startup.applicationLoading'))
      await expect(page.locator('#library-page')).toHaveCount(0)
      await expect(page.locator('html')).toHaveAttribute('lang', 'en')
      if (theme === 'light') {
        await expect(page.locator('html')).toHaveClass(/\blight\b/)
        await expect(splash(page).locator('.startup-track span')).toHaveCSS('animation-name', 'none')
      } else await expect(page.locator('html')).not.toHaveClass(/\blight\b/)
      await expect(splash(page).locator('img')).toHaveCSS('width', '96px')
      await expect(splash(page).locator('.startup-track')).toHaveCSS('width', '220px')
      expect(await splash(page).evaluate(element => {
        const root = document.documentElement
        return element.clientWidth === root.clientWidth && element.clientHeight === root.clientHeight &&
          element.scrollWidth === element.clientWidth && element.scrollHeight === element.clientHeight
      })).toBe(true)

      await page.locator('html').evaluate(element => { element.setAttribute('data-startup-document', 'same') })
      const close = splash(page).getByRole('button', { name: t('en', 'window.close'), exact: true })
      await close.press('Enter')
      await expect(page.locator('html')).toHaveAttribute('data-mimicked-window-action', 'close')
      gate.release()
      await expect(page.locator('#library-page')).toBeVisible()
      await expect(splash(page)).toHaveCount(0)
      await expect(page.locator('html')).toHaveAttribute('data-startup-document', 'same')
      await expect(page.locator('header').getByRole('button', { name: t('en', 'window.close'), exact: true })).toBeFocused()
      await expect(page).toHaveURL(/#library$/)
    } finally { gate.release() }
  })
}

test('browser preview mounts eagerly without the desktop startup presentation', async ({ page }) => {
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      document.documentElement.dataset.browserAppAtDomContentLoaded = String(!!document.querySelector('#library-page'))
    }, { once: true })
  })
  const gate = await holdStartupModule(page)
  try {
    await page.goto('/#library', { waitUntil: 'commit' })
    await gate.requested
    await expect(splash(page)).toHaveCount(0)
    gate.release()
    await page.waitForLoadState('domcontentloaded')
    await expect(page.locator('html')).toHaveAttribute('data-browser-app-at-dom-content-loaded', 'true')
    await expect(page.locator('#library-page')).toBeVisible()
    await expect(splash(page)).toHaveCount(0)
  } finally { gate.release() }
})

test('a failed desktop application load stops progress and leaves the native controls available', async ({ page }) => {
  await stubWindow(page)
  const gate = await holdStartupModule(page, 'failed')
  try {
    await page.goto('/desktop.html#library', { waitUntil: 'commit' })
    await expect(splash(page).getByRole('status')).toHaveText(t('en', 'startup.applicationLoading'))
    gate.release()
    await expect(splash(page).getByRole('alert')).toHaveText(t('en', 'startup.applicationFailed'))
    await expect(splash(page).getByRole('status')).toHaveCount(0)
    await expect(splash(page).locator('.startup-track')).toHaveCount(0)
    await expect(page.locator('#app')).toBeHidden()
    await splash(page).getByRole('button', { name: t('en', 'window.close'), exact: true }).press('Enter')
    await expect(page.locator('html')).toHaveAttribute('data-mimicked-window-action', 'close')
    await splash(page).getByRole('button', { name: t('en', 'startup.reload'), exact: true }).click()
    await expect(page.locator('#library-page')).toBeVisible()
    await expect(splash(page)).toHaveCount(0)
  } finally { gate.release() }
})
