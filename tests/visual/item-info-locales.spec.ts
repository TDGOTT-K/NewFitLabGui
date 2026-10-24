import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import officialFixture from '../../src/lib/catalog/official-test-fixture.json' with { type: 'json' }
import { officialName } from '../../src/lib/catalog/localization'
import { catalogs, renderMessage, t } from '../../src/lib/i18n/keyed/messages'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { unavailableQuote } from '../../src/lib/providers/client'
import type { MarketQuote } from '../../src/lib/providers/types'
import { quoteLabel, quoteSourceMessage } from '../../src/lib/item-info/presentation'

async function setLocale(page: Page, locale: Language) {
  await page.evaluate(async locale => {
    const path = '/src/lib/settings/language.svelte.ts'
    const { language } = await import(/* @vite-ignore */ path)
    language.set(locale)
  }, locale)
}

async function quoteDate(page: Page, pane: Locator, quote: MarketQuote, locale: Language) {
  // Date.toLocaleString's default date+time fields, independently specified.
  // Omit timeZone intentionally: quote provenance uses the device-local zone.
  const { fetchedAt, epoch } = await page.evaluate(({ at, locale }) => {
    const formatter = new Intl.DateTimeFormat(locale, {
      year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric',
    })
    return { fetchedAt: at === null ? '' : formatter.format(new Date(at)), epoch: formatter.format(0) }
  }, { at: quote.source.fetchedAt, locale })
  const expected = renderMessage(locale, quoteSourceMessage(quote, fetchedAt))
  const price = pane.locator('.info-identity p')
  await expect(price).toHaveAttribute('title', expected)
  await expect(price).toHaveAttribute('aria-describedby', 'info-price-source')
  await expect(pane.locator('#info-price-source')).toHaveText(expected)
  await expect(price).toHaveAccessibleDescription(expected)
  if (quote.source.fetchedAt === null) {
    // Null provenance must stay date-free, never an epoch or stringified null.
    await expect(price).not.toHaveAttribute('title', /1970|Invalid Date|\bnull\b/)
    await expect(pane.locator('#info-price-source')).not.toContainText(epoch)
  } else {
    expect(fetchedAt).not.toBe(epoch)
    const wrongDate = renderMessage(locale, quoteSourceMessage(quote, epoch))
    await expect(price).not.toHaveAttribute('title', wrongDate)
    await expect(pane.locator('#info-price-source')).not.toHaveText(wrongDate)
  }
}

async function screenshot(page: Page, info: TestInfo, name: string) {
  const output = join(process.cwd(), 'test-results', 'host-catalog-localization')
  mkdirSync(output, { recursive: true })
  const path = join(output, `${name}.png`)
  await page.screenshot({ path })
  await info.attach(name, { path, contentType: 'image/png' })
}

async function noOverflow(root: Locator) {
  const failures = await root.evaluate(root => {
    const bounds = root.getBoundingClientRect()
    const failures: string[] = []
    for (const element of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
      if (!(element instanceof HTMLElement) || element.getBoundingClientRect().width === 0) continue
      if (element.classList.contains('sr-only')) continue
      const rect = element.getBoundingClientRect()
      if (element.clientWidth > 0 && element.scrollWidth > element.clientWidth ||
        rect.left < bounds.left || rect.right > bounds.right) failures.push(element.id || element.className || element.tagName)
      for (const child of element.childNodes) {
        if (child.nodeType !== Node.TEXT_NODE || !child.textContent?.trim()) continue
        const range = document.createRange()
        range.selectNodeContents(child)
        for (const text of range.getClientRects()) {
          if (text.left < rect.left || text.right > rect.right) failures.push(`text: ${child.textContent.trim()}`)
        }
      }
    }
    return failures
  })
  expect(failures, 'strict zero horizontal overflow for rendered item text and controls').toEqual([])
}

for (const locale of Object.keys(languages) as Language[]) for (const theme of ['dark', 'light'] as const) {
  test(`standalone item information ${locale}/${theme}: keyed metadata, status and strict overflow`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Seven-locale review screenshots are not frozen references')
    await page.addInitScript(({ locale, theme }) => {
      localStorage.setItem('fitlab-language', locale)
      localStorage.setItem('fitlab.theme', theme)
    }, { locale, theme })
    await page.goto('/#library')
    await page.locator('.library-row').first().click()
    await page.route('**/rifter.png', route => route.abort())
    const rifter = officialFixture.items.find(item => item.type.typeId === 587)!
    await page.evaluate(async item => {
      const storePath = '/src/lib/workbench/store.svelte.ts', infoPath = '/src/lib/item-info/state.svelte.ts'
      const { workbench } = await import(/* @vite-ignore */ storePath)
      const { itemInfo } = await import(/* @vite-ignore */ infoPath)
      // Component fixture only. The real Host/Electron gate remains mandatory and unmocked.
      const client = Object.create(workbench.catalogClient)
      Object.defineProperty(client, 'source', { value: 'engine' })
      const state = window as unknown as { releaseItemInfo: () => void; itemInfoCalls: number }
      state.itemInfoCalls = 0
      client.type = async (typeId: number) => {
        state.itemInfoCalls++
        return new Promise(resolve => { state.releaseItemInfo = () => resolve({ status: 'available', value: {
          typeId, name: item.type.name, englishName: item.type.name, groupId: item.type.groupId,
          path: [`Category ${item.type.categoryId}`, item.groupName], names: item.type.names,
          pathNames: [item.type.categoryNames, item.type.groupNames], attributes: item.attributes,
          attributeInfo: item.attributeInfo, description: '设置 {name} $& <script> · заметки · ユーザー文章',
        } }) })
      }
      itemInfo.open(item.type.typeId, client, document.querySelector('#ship'), true)
    }, rifter)
    const window = page.locator('#info-window')
    const catalog = catalogs[locale]
    const tag = `item-info-${locale}-${theme}`
    await expect(window.locator('#info-content')).toHaveAttribute('aria-busy', 'true')
    await expect(window.locator('[role="status"]')).toHaveText(catalog['itemInfo.loading'])
    await expect(window.locator('#info-title')).toHaveText(t(locale, 'catalog.itemIdentity', { typeId: 587 }))
    await noOverflow(window)
    await screenshot(page, info, `${tag}-loading`)
    await page.evaluate(() => (window as unknown as { releaseItemInfo: () => void }).releaseItemInfo())
    await expect(window.locator('#info-content')).toHaveAttribute('aria-busy', 'false')
    await expect(window.locator('h2')).toHaveText(officialName(rifter.type.names, locale)!)
    await expect(window.locator('#info-title')).toContainText(officialName(rifter.type.groupNames, locale)!)
    await expect(window.locator('#info-close')).toHaveAttribute('aria-label', catalog['itemInfo.close'])
    await expect(window.locator('.info-identity p')).toHaveAttribute('aria-label', catalog['itemInfo.valuationLabel'])
    await expect(window.locator('.info-identity p')).toHaveText(catalog['itemInfo.quoteDisconnected'])
    await expect(window.getByLabel(catalog['itemInfo.imageUnavailable'])).toBeVisible()
    await expect(window.locator('.info-description')).toHaveText('设置 {name} $& <script> · заметки · ユーザー文章')
    await expect(window.locator('#info-price-source')).toHaveText(t(locale, 'itemInfo.quoteSourceDisconnectedConsent', { provider: 'ESI Tranquility' }))
    await expect(window.locator('#info-source')).toContainText(catalog['catalog.sourceMetadata'])
    const base = window.locator('.info-tabs button').filter({ hasText: catalog['itemInfo.tabBase'] })
    await base.click()
    await expect(window.locator('[data-attribute-id="37"] td').nth(0)).toHaveText(
      officialName(rifter.attributeInfo['37']!.displayName, locale)!)
    await expect(window.locator('[data-attribute-id="37"] td').nth(2)).toHaveText(
      officialName(rifter.attributeInfo['37']!.unit!.displayName, locale)!)
    await expect(window.locator('[role="status"]')).toContainText(catalog['catalog.metadataReady'])
    await noOverflow(window)
    await expect(page.locator('html')).toHaveClass(theme === 'light' ? /light/ : /^(?!.*light)/)
    await screenshot(page, info, `${tag}-metadata`)
    for (const [tab, messages] of [
      ['itemInfo.tabTraits', ['itemInfo.traitsUnavailable', 'itemInfo.traitsCalculationNote']],
      ['itemInfo.tabRequirements', ['itemInfo.requirementsUnavailable']],
      ['itemInfo.tabEffects', ['itemInfo.effectsUnavailable']],
    ] as const) {
      await window.getByRole('button', { name: catalog[tab], exact: true }).click()
      await expect(window.locator('[data-info-pane] p')).toHaveText(messages.map(key => catalog[key]))
      await noOverflow(window)
      await screenshot(page, info, `${tag}-${tab.split('.').at(-1)}`)
    }
    expect(await page.evaluate(() => (window as unknown as { itemInfoCalls: number }).itemInfoCalls)).toBe(1)
  })

  test(`standalone item states ${locale}/${theme}: quotes and retained diagnostics react without requests`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Synthetic component states; real Host acceptance stays mandatory')
    const fresh: MarketQuote = { ...unavailableQuote(587), status: 'available', value: 1234.567,
      source: { ...unavailableQuote(587).source, cacheState: 'fresh', reason: null,
        fetchedAt: '2026-01-01T00:00:00Z', contentSha256: 'a'.repeat(64) } }
    const quotes: MarketQuote[] = [
      { ...unavailableQuote(587), source: { ...unavailableQuote(587).source, reason: 'CONSENT_REQUIRED' } },
      fresh, { ...fresh, source: { ...fresh.source, cacheState: 'cached' } },
      { ...fresh, source: { ...fresh.source, cacheState: 'stale', reason: 'PROVIDER_UNAVAILABLE' } },
      { ...fresh, status: 'missing', value: null }, unavailableQuote(587, 'PROVIDER_UNAVAILABLE'),
      { ...fresh, value: 0.001 }, { ...fresh, value: 0 },
    ]
    await page.addInitScript(({ locale, theme, quotes }) => {
      localStorage.setItem('fitlab-language', locale); localStorage.setItem('fitlab.theme', theme)
      let index = 0
      const state = window as unknown as { itemQuoteCalls: number; itemQuoteFixture: () => { quotes: MarketQuote[]; index: number } }
      state.itemQuoteCalls = 0
      state.itemQuoteFixture = () => ({ quotes, index })
      window.fitlabProviders = { ssoStatus: async () => ({}), marketQuote: async typeId => {
        if (typeId !== 587) throw new Error('Unexpected fixture type')
        state.itemQuoteCalls++
        return quotes[index++] ?? quotes[0]
      } }
    }, { locale, theme, quotes })
    const requests: string[] = []
    page.on('request', request => { if (/esi\.evetech|login\.eveonline/.test(request.url())) requests.push(request.url()) })
    await page.route('**/rifter.png', route => route.abort())
    await page.goto('/#library')
    await page.locator('.library-row').first().click()
    const rifter = officialFixture.items.find(item => item.type.typeId === 587)!
    await page.evaluate(async item => {
      const storePath = '/src/lib/workbench/store.svelte.ts', infoPath = '/src/lib/item-info/state.svelte.ts'
      const contractPath = '/src/lib/engine/host-contract.ts'
      const { workbench } = await import(/* @vite-ignore */ storePath)
      const { itemInfo } = await import(/* @vite-ignore */ infoPath)
      const { HostClientError } = await import(/* @vite-ignore */ contractPath)
      const client = Object.create(workbench.catalogClient)
      Object.defineProperty(client, 'source', { value: 'engine' })
      const state = window as unknown as { openItemState: (mode: string) => void; itemStateCalls: number }
      state.itemStateCalls = 0
      state.openItemState = mode => {
        client.type = async (typeId: number) => {
          state.itemStateCalls++
          if (mode === 'error') throw new HostClientError('ENGINE_TIMEOUT', 'private path token stderr')
          if (mode === 'unavailable') return { status: 'unavailable', reason: 'private source reason' }
          return { status: 'available', value: {
            typeId: mode === 'mismatch' ? typeId + 1 : typeId, name: item.type.name,
            englishName: item.type.name, names: item.type.names, groupId: item.type.groupId,
            path: [`Category ${item.type.categoryId}`, item.groupName], pathNames: [item.type.categoryNames, item.type.groupNames],
          } }
        }
        itemInfo.open(item.type.typeId, client, document.querySelector('#ship'), true)
      }
    }, rifter)
    const pane = page.locator('#info-window')
    const tag = `item-info-states-${locale}-${theme}`
    const inspectorBefore = await page.locator('.inspector').innerText()
    const open = async (mode: string) => page.evaluate(mode => (window as unknown as { openItemState: (mode: string) => void }).openItemState(mode), mode)
    for (const [index, quote] of quotes.entries()) {
      await open('available')
      const price = pane.locator('.info-identity p')
      await expect(price).toHaveAttribute('data-cache-state', quote.source.cacheState)
      const expectedLabel = (locale: Language) => renderMessage(locale, quoteLabel(quote,
        quote.status === 'available' ? new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(quote.value!) : '',
        new Intl.NumberFormat(locale).format(0.01)))
      await expect(price).toHaveText(expectedLabel(locale))
      await quoteDate(page, pane, quote, locale)
      await pane.getByRole('button', { name: catalogs[locale]['itemInfo.tabBase'], exact: true }).click()
      await expect(pane.locator('[data-info-pane] p')).toHaveText(catalogs[locale]['itemInfo.attributesUnavailable'])
      await noOverflow(pane)
      await screenshot(page, info, `${tag}-quote-${index}`)
      {
        const retained = () => page.evaluate(async () => {
          const path = '/src/lib/workbench/store.svelte.ts'
          const { workbench } = await import(/* @vite-ignore */ path)
          const state = window as unknown as { itemQuoteFixture: () => { quotes: MarketQuote[]; index: number } }
          return { quoteFixture: state.itemQuoteFixture(), draft: workbench.snapshot(), inputVersion: workbench.computation.inputVersion }
        })
        const beforeLocale = await retained()
        expect(beforeLocale.quoteFixture).toEqual({ quotes, index: index + 1 })
        const alternate = locale === 'en' ? 'fr' : 'en'
        await setLocale(page, alternate)
        await expect(price).toHaveText(expectedLabel(alternate))
        await quoteDate(page, pane, quote, alternate)
        await expect(pane.locator('#info-close')).toHaveAttribute('aria-label', catalogs[alternate]['itemInfo.close'])
        expect(await retained()).toEqual(beforeLocale)
        expect(await page.evaluate(() => (window as unknown as { itemQuoteCalls: number }).itemQuoteCalls)).toBe(index + 1)
        expect(await page.evaluate(() => (window as unknown as { itemStateCalls: number }).itemStateCalls)).toBe(index + 1)
        await setLocale(page, locale)
        await expect(price).toHaveText(expectedLabel(locale))
        await quoteDate(page, pane, quote, locale)
        await expect(pane.locator('.info-tabs button[aria-pressed=true]')).toHaveText(catalogs[locale]['itemInfo.tabBase'])
        expect(await retained()).toEqual(beforeLocale)
        expect(await page.evaluate(() => (window as unknown as { itemQuoteCalls: number }).itemQuoteCalls)).toBe(index + 1)
        expect(await page.evaluate(() => (window as unknown as { itemStateCalls: number }).itemStateCalls)).toBe(index + 1)
      }
      await page.keyboard.press('Escape')
    }
    for (const [mode, key, params] of [
      ['unavailable', 'itemInfo.diagnosticCatalogUnavailable', {}],
      ['mismatch', 'itemInfo.diagnosticIdentityMismatch', { typeId: 587 }],
      ['error', 'itemInfo.diagnosticEngineTimeout', { code: 'ENGINE_TIMEOUT' }],
    ] as const) {
      await open(mode)
      await expect(pane.locator('[role="status"]')).toHaveText(t(locale, key, params))
      await expect(pane.locator('#info-content')).toHaveAttribute('aria-busy', 'false')
      await expect(pane.locator('h2')).toHaveCount(0)
      await expect(pane).not.toContainText(/private|token|stderr/)
      await noOverflow(pane)
      await screenshot(page, info, `${tag}-${mode}`)
      const alternate = locale === 'en' ? 'fr' : 'en'
      await setLocale(page, alternate)
      await expect(pane.locator('[role="status"]')).toHaveText(t(alternate, key, params))
      await setLocale(page, locale)
      await page.keyboard.press('Escape')
    }
    expect(await page.evaluate(() => (window as unknown as { itemStateCalls: number }).itemStateCalls)).toBe(quotes.length + 3)
    expect(await page.locator('.inspector').innerText()).toBe(inspectorBefore)
    expect(requests).toEqual([])
    await expect(page.locator('#ship')).toBeFocused()
  })
}
