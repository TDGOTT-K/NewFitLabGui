import { expect, test, type Page } from '@playwright/test'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { t } from '../../src/lib/i18n/keyed/messages'

const key = 'newfitlab.gui.announcements.read.v1'
const fixture = [
  { id: 'update', kind: 'update', title: 'Synthetic update notice', body: '<b>Not HTML</b>\n' + 'long'.repeat(100),
    publishedAt: Date.UTC(2026, 10, 2), startup: false },
  { id: 'startup', kind: 'info', title: 'Synthetic startup notice', body: 'Nonpersonal announcement test copy.',
    publishedAt: Date.UTC(2026, 10, 1), startup: true },
] as const
type FixtureItem = Omit<(typeof fixture)[number], 'id' | 'title'> & { id: string; title: string }
type Reply = { status: 'available'; items: readonly FixtureItem[] } |
  { status: 'unavailable' | 'invalid' }
type Control = { calls: number; pending: ((result: Reply) => void)[] }

async function prepare(page: Page, locale: Language = 'en', theme = 'dark', denied = false) {
  await page.addInitScript(({ locale, theme, denied, key }) => {
    const control: Control = { calls: 0, pending: [] }
    localStorage.setItem('fitlab-language', locale)
    localStorage.setItem('fitlab.theme', theme)
    localStorage.setItem('fitlab.announcements.read.v1', 'synthetic legacy sentinel')
    if (denied) {
      const set = Storage.prototype.setItem
      Storage.prototype.setItem = function (name: string, value: string) {
        if (name === key) throw new DOMException('synthetic private quota message', 'QuotaExceededError')
        return set.call(this, name, value)
      }
    }
    Object.assign(window, { announcementFixture: control, fitlabAnnouncements: {
      refresh: () => { control.calls++; return new Promise<Reply>(resolve => { control.pending.push(resolve) }) },
    } })
  }, { locale, theme, denied, key })
  await page.goto('/#library')
  await expect.poll(() => requests(page)).toBe(1)
}

const requests = (page: Page) => page.evaluate(() => (window as unknown as { announcementFixture: Control }).announcementFixture.calls)
const deliver = (page: Page, reply: Reply, index = 0) => page.evaluate(({ result, index }) => {
  const { pending } = (window as unknown as { announcementFixture: Control }).announcementFixture
  pending.splice(index, 1)[0]!(result)
}, { result: reply, index })
const settings = (page: Page) => page.locator('#flow-dialog[open]')
const viewer = (page: Page) => page.locator('#announcements-dialog')
const status = (page: Page) => settings(page).locator('[data-announcement-status]')
const trigger = (page: Page, locale: Language = 'en') => settings(page).getByRole('button', { name: t(locale, 'settings.announcements.view') })
const openSettings = (page: Page, locale: Language = 'en') => page.getByRole('link', { name: t(locale, 'header.settings'), exact: true }).click()
const savedIds = (page: Page) => page.evaluate(name => localStorage.getItem(name), key)

test.beforeEach(({}, info) => { test.skip(info.project.name !== 'new', 'Current GUI announcement fixture') })

for (const locale of Object.keys(languages) as Language[]) for (const theme of ['dark', 'light']) {
  test(`announcement viewer keeps literal text, intact controls and focus (${locale}, ${theme})`, async ({ page }) => {
    await prepare(page, locale, theme)
    await deliver(page, { status: 'available', items: [] })
    await openSettings(page, locale)
    await expect(status(page)).toHaveText(t(locale, 'settings.announcements.empty'))
    await trigger(page, locale).click()
    await expect(status(page)).toHaveText(t(locale, 'settings.announcements.loading'))
    await expect.poll(() => requests(page)).toBe(2)
    await deliver(page, { status: 'available', items: fixture })
    await expect(viewer(page)).toBeVisible()
    if (theme === 'light') await expect(page.locator('html')).toHaveClass(/\blight\b/)
    else await expect(page.locator('html')).not.toHaveClass(/\blight\b/)
    await expect(viewer(page)).toHaveCSS('width', '580px')
    await expect(viewer(page).locator('article h3')).toHaveText(fixture.map(item => item.title))
    await expect(viewer(page).locator('article p').first()).toContainText('<b>Not HTML</b>')
    await expect(viewer(page).locator('article p b')).toHaveCount(0)
    await expect(viewer(page).getByRole('button', { name: t(locale, 'settings.announcements.updateUnavailable') })).toBeDisabled()
    expect(await viewer(page).evaluate(node => [node, ...node.querySelectorAll<HTMLElement>('article, h2, button, p')]
      .filter(element => element.scrollWidth > element.clientWidth + 1).map(element => element.tagName))).toEqual([])
    const close = viewer(page).getByRole('button', { name: t(locale, 'settings.announcements.close') })
    const acknowledge = viewer(page).getByRole('button', { name: t(locale, 'settings.announcements.acknowledge') })
    await expect(close).toBeFocused()
    await page.keyboard.press('Shift+Tab'); await expect(acknowledge).toBeFocused()
    await page.keyboard.press('Escape'); await expect(viewer(page)).not.toBeVisible()
    await expect(trigger(page, locale)).toBeFocused()
    await expect(status(page)).toHaveText(t(locale, 'settings.announcements.count', { total: 2, unread: 0 }))
    expect(await savedIds(page)).toBe('["update","startup"]')
    expect(await page.evaluate(() => localStorage.getItem('fitlab.announcements.read.v1'))).toBe('synthetic legacy sentinel')
  })
}

test('startup marks only displayed rows and does not repeat a read notice after reload', async ({ page }) => {
  await prepare(page)
  await deliver(page, { status: 'available', items: fixture })
  await expect(viewer(page)).toBeVisible()
  await expect(viewer(page).locator('article h3')).toHaveText([fixture[1].title])
  await viewer(page).getByRole('button', { name: t('en', 'settings.announcements.acknowledge') }).click()
  expect(await savedIds(page)).toBe('["startup"]')
  await openSettings(page)
  await expect(status(page)).toHaveText(t('en', 'settings.announcements.count', { total: 2, unread: 1 }))

  await page.reload()
  await expect.poll(() => requests(page)).toBe(1)
  const fresh = { ...fixture[1], id: 'fresh', title: 'New synthetic startup notice' }
  await deliver(page, { status: 'available', items: [fresh, ...fixture] })
  await expect(viewer(page)).toBeVisible()
  await expect(viewer(page).locator('article h3')).toHaveText([fresh.title])
  expect(await savedIds(page)).toBe('["startup"]')
  await page.keyboard.press('Escape')
  await expect(viewer(page)).not.toBeVisible()
  await openSettings(page)
  await expect(status(page)).toHaveText(t('en', 'settings.announcements.count', { total: 3, unread: 1 }))
  expect(await savedIds(page)).toBe('["startup","fresh"]')
})

test('a pending startup notice neither interrupts nor takes focus from a Library edit', async ({ page }) => {
  await prepare(page)
  const search = page.locator('#library-search')
  await search.fill('synthetic query')
  await deliver(page, { status: 'available', items: fixture })
  await expect(search).toBeFocused()
  await expect(search).toHaveValue('synthetic query')
  await openSettings(page)
  await expect(status(page)).toHaveText(t('en', 'settings.announcements.count', { total: 2, unread: 2 }))
  await expect(viewer(page)).not.toBeVisible()
  expect(await savedIds(page)).toBeNull()
})

test('a completed modal episode retires startup; a Settings reply cannot follow navigation and reopen', async ({ page }) => {
  await prepare(page)
  await openSettings(page)
  await page.keyboard.press('Escape')
  await expect(settings(page)).toHaveCount(0)
  await deliver(page, { status: 'available', items: fixture })
  await openSettings(page)
  await expect(status(page)).toHaveText(t('en', 'settings.announcements.count', { total: 2, unread: 2 }))
  await expect(viewer(page)).not.toBeVisible()
  await trigger(page).click()
  await expect.poll(() => requests(page)).toBe(2)
  await page.evaluate(() => { location.hash = '#characters' })
  await expect(settings(page)).toHaveCount(0)
  await openSettings(page)
  await deliver(page, { status: 'available', items: [fixture[0]] })
  await expect(status(page)).toHaveText(t('en', 'settings.announcements.count', { total: 2, unread: 2 }))
  await expect(viewer(page)).not.toBeVisible()
  expect(await savedIds(page)).toBeNull()
})

test('invalid, unavailable and failed read persistence remain distinct and retryable', async ({ page }) => {
  await prepare(page, 'en', 'dark', true)
  await openSettings(page)
  await deliver(page, { status: 'invalid' })
  await expect(status(page)).toHaveText(t('en', 'settings.announcements.invalid'))
  await trigger(page).click()
  await expect.poll(() => requests(page)).toBe(2)
  await deliver(page, { status: 'unavailable' })
  await expect(status(page)).toHaveText(t('en', 'settings.announcements.unavailable'))
  await trigger(page).click()
  await expect.poll(() => requests(page)).toBe(3)
  await deliver(page, { status: 'available', items: fixture })
  await expect(viewer(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(settings(page).getByText(t('en', 'settings.announcements.readFailed'))).toBeVisible()
  await expect(status(page)).toHaveText(t('en', 'settings.announcements.count', { total: 2, unread: 2 }))
  expect(await savedIds(page)).toBeNull()
  await expect(page.getByText('synthetic private quota message')).toHaveCount(0)
})

test('a replaced request cannot change the visible rows or grant another read receipt', async ({ page }) => {
  await prepare(page)
  await deliver(page, { status: 'available', items: [] })
  await openSettings(page)
  await trigger(page).click()
  await trigger(page).click()
  await expect.poll(() => requests(page)).toBe(3)
  await deliver(page, { status: 'available', items: [fixture[0]] }, 1)
  await expect(viewer(page).locator('article h3')).toHaveText([fixture[0].title])
  await deliver(page, { status: 'available', items: [fixture[1]] })
  await expect(viewer(page).locator('article h3')).toHaveText([fixture[0].title])
  await page.keyboard.press('Escape')
  await expect(viewer(page)).not.toBeVisible()
  expect(await savedIds(page)).toBe('["update"]')
})
