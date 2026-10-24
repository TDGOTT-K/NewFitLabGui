import { expect, test, type Page } from '@playwright/test'
import { catalogs, t } from '../../src/lib/i18n/keyed/messages'
import { languages, type Language } from '../../src/lib/i18n/languages'
import type { AccountStatus } from '../../src/lib/providers/accounts'

const initial = (): AccountStatus => ({ characters: [], startupSyncIds: [], errors: [], encryptionAvailable: true,
  hostAvailable: false, marketEnabled: false, code: null })
const people = () => [{ characterId: 90000001, name: '<Synthetic & Pilot> Ω', lastSync: null },
  { characterId: 90000002, name: 'Synthetic second pilot', lastSync: '2026-01-01T00:00:00Z' }]
const states = ['empty', 'multiple', 'no-encryption', 'relogin', 'port-busy', 'market-enabled'] as const

async function accountDates(page: Page, value: AccountStatus, locale: Language) {
  await expect(page.locator('[data-character-id]')).toHaveCount(value.characters.length)
  for (const character of value.characters) {
    const date = page.locator(`[data-character-id="${character.characterId}"] > p`).nth(1)
    if (character.lastSync === null) {
      // Exact whole copy rejects an invented epoch/current date for absent data.
      await expect(date).toHaveText(catalogs[locale]['accounts.neverSynced'])
    } else {
      // Independent browser Intl oracle: account dates deliberately use UTC,
      // not the device timezone or the renderer's date helper.
      const { expected, wrongZone } = await page.evaluate(({ at, locale }) => {
        const options = { dateStyle: 'medium', timeStyle: 'short' } as const
        return {
          expected: new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(new Date(at)),
          wrongZone: new Intl.DateTimeFormat(locale, { ...options, timeZone: 'Pacific/Honolulu' }).format(new Date(at)),
        }
      }, { at: character.lastSync, locale })
      await expect(date).toHaveText(t(locale, 'accounts.lastSync', { time: expected }))
      // Bounded negative control: a plausible non-UTC timestamp is not accepted.
      expect(expected).not.toBe(wrongZone)
      await expect(date).not.toHaveText(t(locale, 'accounts.lastSync', { time: wrongZone }))
    }
  }
}

for (const locale of Object.keys(languages) as Language[]) for (const theme of ['dark', 'light'] as const) {
  test(`account settings ${locale}/${theme}: six synthetic states, controls and retained locale`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'new', 'Review evidence only, never frozen baselines')
    const requests: string[] = []
    page.on('request', request => { if (/login\.eveonline|esi\.evetech|\/api\/eve/.test(request.url())) requests.push(request.url()) })
    await page.addInitScript(() => {
      let value: AccountStatus = { characters: [], startupSyncIds: [], errors: [], encryptionAvailable: true,
        hostAvailable: false, marketEnabled: false, code: null }
      const calls: unknown[] = []
      Object.assign(window, { accountFixture: {
        set: (next: AccountStatus) => { value = next }, get: () => value, calls,
      } })
      window.fitlabAccounts = {
        status: async () => { calls.push('status'); return value },
        login: async () => { calls.push('login'); return { ...value, code: 'HOST_UNAVAILABLE' } },
        sync: async characterId => { calls.push(['sync', characterId]); return { ...value, code: 'HOST_UNAVAILABLE' } },
        forget: async characterId => { calls.push(['forget', characterId]); value = { ...value,
          characters: value.characters.filter(c => c.characterId !== characterId), startupSyncIds: value.startupSyncIds.filter(id => id !== characterId),
          errors: value.errors.filter(e => e.characterId !== characterId) }; return value },
        startup: async (characterId, enabled) => { calls.push(['startup', characterId, enabled]); value = { ...value,
          startupSyncIds: [...value.startupSyncIds.filter(id => id !== characterId), ...(enabled ? [characterId] : [])] }; return value },
        market: async enabled => { calls.push(['market', enabled]); value = { ...value, marketEnabled: enabled }; return value },
      }
    })
    await page.goto('/#library')
    const before = await page.evaluate(() => ({ ...localStorage }))
    for (const state of states) {
      const value = initial()
      if (state !== 'empty' && state !== 'market-enabled') value.characters = people()
      if (state === 'multiple') value.startupSyncIds = [90000002]
      if (state === 'no-encryption') value.encryptionAvailable = false
      if (state === 'relogin') value.errors = [{ characterId: 90000001, code: 'RELOGIN_REQUIRED' }]
      if (state === 'port-busy') value.code = 'PORT_BUSY'
      if (state === 'market-enabled') value.marketEnabled = true
      await page.evaluate(next => (window as unknown as { accountFixture: { set(value: AccountStatus): void } }).accountFixture.set(next), value)
      await page.locator('.utility-navigation a[aria-haspopup=dialog]').first().click()
      await page.locator('#settings-language').selectOption(locale)
      await page.locator('#settings-theme').selectOption(theme)
      await page.locator('[data-provider-settings]').click()
      await expect(page.locator('.provider-settings')).toHaveAttribute('aria-busy', 'false')
      await expect(page.locator('[data-account-login]')).toBeDisabled()
      await expect(page.locator('[data-host-unavailable]')).toHaveText(catalogs[locale]['accounts.hostUnavailable'])
      await expect(page.locator('[data-market-enabled]')).toBeChecked({ checked: value.marketEnabled })
      if (value.characters.length) await expect(page.locator('[data-character-id="90000001"] h4')).toHaveText(people()[0]!.name)
      if (state === 'no-encryption') {
        await expect(page.locator('[data-encryption-notice]')).toHaveText(catalogs[locale]['accounts.noEncryption'])
        for (const input of await page.locator('[data-character-id] input').all()) await expect(input).toBeDisabled()
      }
      if (state === 'relogin') await expect(page.locator('[data-character-id="90000001"] [role=status]')).toHaveText(catalogs[locale]['accounts.relogin'])
      if (state === 'port-busy') await expect(page.locator('[data-account-status]')).toHaveText(catalogs[locale]['accounts.portBusy'])
      // Locale changes redraw retained state without repeating status or control operations.
      const callsBefore = await page.evaluate(() => (window as unknown as { accountFixture: { calls: unknown[] } }).accountFixture.calls.length)
      const retained = () => page.evaluate(() => {
        const fixture = (window as unknown as { accountFixture: { get(): AccountStatus; calls: unknown[] } }).accountFixture
        return { value: fixture.get(), calls: fixture.calls }
      })
      const beforeLocale = await retained()
      expect(beforeLocale.value).toEqual(value)
      await accountDates(page, value, locale)
      const alternate = locale === 'en' ? 'ja' : 'en'
      await page.locator('#provider-language').selectOption(alternate)
      await accountDates(page, value, alternate)
      expect(await retained()).toEqual(beforeLocale)
      await page.locator('#provider-language').selectOption(locale)
      await accountDates(page, value, locale)
      expect(await retained()).toEqual(beforeLocale)
      expect(await page.evaluate(() => (window as unknown as { accountFixture: { calls: unknown[] } }).accountFixture.calls.length)).toBe(callsBefore)
      const overflow = await page.locator('.provider-settings').evaluate(root => {
        const body = root.closest('.flow-body') as HTMLElement
        const outside: string[] = []
        for (const node of root.querySelectorAll<HTMLElement>('p, h3, h4, button, select, label')) {
          if (node.scrollWidth > node.clientWidth) outside.push(node.tagName)
        }
        if (body.scrollWidth > body.clientWidth) outside.push('body')
        return outside
      })
      expect(overflow).toEqual([])
      const body = page.locator('#flow-dialog .flow-body')
      await body.evaluate(element => { element.scrollTop = 0 })
      // Capture every scroll position needed to review the complete surface.
      const dimensions = await body.evaluate(element => ({ height: element.clientHeight, scroll: element.scrollHeight }))
      const stops = Math.max(1, Math.ceil(dimensions.scroll / dimensions.height))
      for (let position = 0; position < stops; position++) {
        await body.evaluate((element, top) => { element.scrollTop = top }, position * dimensions.height)
        const path = testInfo.outputPath(`settings-accounts-${locale}-${theme}-${state}-${position}.png`)
        await page.locator('#flow-dialog').screenshot({ path })
        await testInfo.attach(`accounts-${state}-${position}`, { path, contentType: 'image/png' })
      }
      if (state === 'multiple') {
        const first = page.locator('[data-character-id="90000001"]')
        await first.locator('input').click()
        await expect(first.locator('input')).toBeChecked()
        await first.getByRole('button', { name: catalogs[locale]['accounts.sync'], exact: true }).click()
        await expect(page.locator('[data-account-status]')).toHaveText(catalogs[locale]['accounts.hostUnavailable'])
        await first.getByRole('button', { name: catalogs[locale]['accounts.forget'], exact: true }).click()
        await expect(first).toHaveCount(0)
        await expect(page.locator('[data-character-id="90000002"]')).toBeVisible()
      }
      await page.keyboard.press('Escape')
    }
    expect(requests).toEqual([])
    const after = await page.evaluate(() => ({ ...localStorage }))
    delete before['fitlab-language']; delete before['fitlab.theme']; delete after['fitlab-language']; delete after['fitlab.theme']
    expect(after).toEqual(before)
    expect(await page.evaluate(() => (window as unknown as { accountFixture: { calls: unknown[] } }).accountFixture.calls)).not.toContain('login')
  })
}

test('malformed account metadata is never rendered or written; stable error survives language change', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'new', 'New account boundary')
  await page.addInitScript(() => {
    const bad = async () => ({ characters: [{ characterId: 1, name: 'private diagnostic', refreshToken: 'synthetic-secret' }], code: null })
    window.fitlabAccounts = { status: bad, login: bad, sync: bad, forget: bad, startup: bad, market: bad }
  })
  await page.goto('/#library')
  await page.locator('.utility-navigation a[aria-haspopup=dialog]').first().click()
  await page.locator('[data-provider-settings]').click()
  await expect(page.locator('[data-account-status]')).toHaveText(catalogs['zh-CN']['accounts.failed'])
  await page.locator('#provider-language').selectOption('en')
  await expect(page.locator('[data-account-status]')).toHaveText(catalogs.en['accounts.failed'])
  await expect(page.locator('body')).not.toContainText(/private diagnostic|synthetic-secret/)
})

test('failed preference writes retain previous market/startup choices and sanitized keyed error', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'new', 'New desktop settings boundary')
  await page.addInitScript(value => {
    const status = async () => value
    const failed = async () => { throw new Error('private filesystem credential detail') }
    window.fitlabAccounts = { status, market: failed, startup: failed, login: failed, sync: failed, forget: failed }
  }, { ...initial(), characters: people() })
  await page.goto('/#library')
  await page.locator('.utility-navigation a[aria-haspopup=dialog]').first().click()
  await page.locator('[data-provider-settings]').click()
  await expect(page.locator('.provider-settings')).toHaveAttribute('aria-busy', 'false')
  await page.locator('[data-market-enabled]').click()
  await expect(page.locator('[data-market-enabled]')).not.toBeChecked()
  await expect(page.locator('[data-account-status]')).toHaveText(catalogs['zh-CN']['accounts.failed'])
  await page.locator('[data-character-id="90000001"] input').click()
  await expect(page.locator('[data-character-id="90000001"] input')).not.toBeChecked()
  await expect(page.locator('[data-account-status]')).toHaveText(catalogs['zh-CN']['accounts.failed'])
  await expect(page.locator('body')).not.toContainText('private filesystem credential detail')
})
