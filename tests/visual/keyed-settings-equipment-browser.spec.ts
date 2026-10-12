import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { catalogs, t } from '../../src/lib/i18n/keyed/messages'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { officialName } from '../../src/lib/catalog/localization'
import official from '../../src/lib/catalog/official-test-fixture.json' with { type: 'json' }

async function setLocale(page: Page, value: Language) {
  await page.evaluate(async value => {
    const path = '/src/lib/settings/language.svelte.ts'
    const { language } = await import(/* @vite-ignore */ path)
    language.set(value)
    // Flush Svelte's scheduled effects; avoid background-page animation throttling.
    await new Promise<void>(resolve => queueMicrotask(resolve))
  }, value)
  await expect(page.locator('html')).toHaveAttribute('lang', value)
}

async function retained(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const storage = { ...localStorage }; delete storage['fitlab-language']
    return JSON.stringify({ snapshot: workbench.snapshot(), input: workbench.input,
      past: workbench.past, future: workbench.future, message: workbench.message,
      selected: workbench.selectedTarget, request: workbench.equipmentRequest,
      filter: workbench.catalogFilter, evaluation: workbench.evaluation, storage,
      calls: (window as unknown as { browserCalls: unknown }).browserCalls })
  })
}

async function noOverflow(root: Locator) {
  expect(await root.evaluate(root => {
    const bounds = root.getBoundingClientRect(), failures: string[] = []
    for (const element of [root, ...root.querySelectorAll('*')]) {
      if (!(element instanceof HTMLElement) || !element.checkVisibility({ checkVisibilityCSS: true }) || element.classList.contains('sr-only')) continue
      const rect = element.getBoundingClientRect(), style = getComputedStyle(element)
      if (element.clientWidth && element.scrollWidth > element.clientWidth) failures.push('scroll: ' + (element.id || element.className))
      if (rect.left < bounds.left || rect.right > bounds.right) failures.push('bounds: ' + (element.id || element.className))
      if (style.textOverflow === 'ellipsis') failures.push('ellipsis: ' + element.className)
      if (element instanceof HTMLInputElement) {
        const context = document.createElement('canvas').getContext('2d')!; context.font = style.font
        const width = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
        if (context.measureText(element.value || element.placeholder).width > width) failures.push('input: ' + element.getAttribute('aria-label'))
      }
      for (const child of element.childNodes) {
        if (child.nodeType !== Node.TEXT_NODE || !child.textContent?.trim()) continue
        if (['hidden', 'clip'].includes(style.overflowX)) failures.push('mask: ' + element.className)
        const range = document.createRange(); range.selectNodeContents(child)
        for (const text of range.getClientRects()) {
          if (text.left < rect.left || text.right > rect.right || text.left < bounds.left || text.right > bounds.right) failures.push('text: ' + child.textContent)
        }
      }
    }
    return failures
  }), 'strict zero horizontal text/control overflow, including placeholders; no clipping masks').toEqual([])
}

async function review(page: Page, info: TestInfo, name: string) {
  await noOverflow(page.locator('.catalog-browser'))
  const dialog = page.locator('dialog[aria-labelledby="catalog-notice-title"]')
  if (await dialog.isVisible()) await noOverflow(dialog)
  if (!['fixture', 'menu', 'capability-unavailable', 'path-filter', 'page-error', 'loading', 'abyss'].includes(name)) return
  const path = info.outputPath('settings-equipment-browser-' + name + '.png')
  await page.screenshot({ path }); await info.attach(name, { path, contentType: 'image/png' })
}

async function harness(page: Page) {
  await page.evaluate(async item => {
    const adapterPath = '/src/lib/catalog/adapter.ts', contractPath = '/src/lib/engine/host-contract.ts'
    const storePath = '/src/lib/workbench/store.svelte.ts'
    const { defaultCatalogClient: client } = await import(/* @vite-ignore */ adapterPath)
    const { HostClientError } = await import(/* @vite-ignore */ contractPath)
    const { workbench } = await import(/* @vite-ignore */ storePath)
    const controls = window as unknown as {
      browserCalls: { search: unknown[]; capability: string[]; evaluate: number }
      browserFailPage: boolean; browserCapability: 'unavailable' | 'safe' | 'unknown' | 'available'
      releaseBrowser: () => void
    }
    controls.browserCalls = { search: [], capability: [], evaluate: 0 }
    controls.browserFailPage = false; controls.browserCapability = 'unavailable'
    Object.defineProperty(client, 'source', { value: 'engine', configurable: true })
    // Synthetic presentation harness only; live Host acceptance remains mandatory.
    client.search = async (request: { query: string; offset?: number; filter?: unknown }) => {
      controls.browserCalls.search.push({ query: request.query, offset: request.offset, filter: request.filter })
      const offset = request.offset ?? 0
      if (request.query === 'loading') await new Promise<void>(resolve => { controls.releaseBrowser = resolve })
      if (request.query === 'unknown') throw new Error('SECRET provider text {name}')
      if (request.query === 'safe' || offset && controls.browserFailPage) {
        controls.browserFailPage = false
        throw new HostClientError('ENGINE_TIMEOUT', 'SECRET process stderr', { token: 'SECRET' })
      }
      if (request.query === 'unavailable') return { items: [], source: 'engine', unavailable: 'SECRET canonical reason' }
      if (request.query === 'empty') return { items: [], source: 'engine', total: 0 }
      const names = request.query === 'english' ? { en: item.type.categoryNames.en }
        : request.query === 'missing' ? {} : item.type.categoryNames
      const normalized = { typeId: item.type.typeId + offset, name: item.type.name, englishName: item.type.name,
        groupId: item.type.groupId, names: item.type.names,
        path: [`Category ${item.type.categoryId}`, item.groupName], pathNames: [names, item.type.groupNames] }
      if (request.query === 'partial') return { items: offset ? [normalized] : [], source: 'engine',
        ...(offset ? {} : { nextOffset: 1 }) }
      return { items: [normalized], source: 'engine', total: 2, ...(offset ? {} : { nextOffset: 1 }) }
    }
    for (const kind of ['rack', 'requirements', 'charges'] as const) {
      client[kind] = async () => {
        controls.browserCalls.capability.push(kind)
        if (controls.browserCapability === 'safe') throw new HostClientError('ENGINE_SCHEMA', 'SECRET', { token: 'SECRET' })
        if (controls.browserCapability === 'unknown') throw new Error('SECRET')
        if (controls.browserCapability === 'unavailable') return { status: 'unavailable', reason: 'SECRET canonical reason' }
        return { status: 'available', value: kind === 'rack' ? 'high' : [] }
      }
    }
    workbench.engineClient = { async evaluateFit() { controls.browserCalls.evaluate++; return { items: {}, stats: {}, issues: [] } } }
    workbench.fit = { ...workbench.fit, name: '設定 {name} <b>$&', notes: 'opaque {notes}', tags: ['タグ {tag}'] }
  }, official.items[0]!)
}

for (const locale of Object.keys(languages) as Language[]) for (const theme of ['dark', 'light'] as const) {
  test(`${locale} ${theme}: equipment browser retained presentation and strict overflow`, async ({ page }, info) => {
    test.setTimeout(120000)
    test.skip(info.project.name !== 'new', 'Review evidence only, never frozen references')
    await page.addInitScript(({ locale, theme }) => {
      localStorage.setItem('fitlab-language', locale); localStorage.setItem('fitlab.theme', theme)
    }, { locale, theme })
    await page.route('https://images.evetech.net/**', route => route.abort())
    await page.goto('/#library'); await page.locator('.library-row').first().click()
    const copy = catalogs[locale], search = page.locator('#search'), tree = page.locator('#tree')
    const alternate: Language = locale === 'en' ? 'ru' : 'en'
    const stable = async (check: () => Promise<void>) => {
      const before = await retained(page)
      await setLocale(page, alternate); await check()
      expect(await retained(page)).toBe(before)
      await setLocale(page, locale)
      expect(await retained(page)).toBe(before)
    }
    await expect(page.locator('#count')).toHaveText(t(locale, 'catalog.itemCount', { count: 5085 }))
    await expect(page.locator('#catalog-source')).toHaveText(copy['catalog.fixtureSource'])
    await expect(page.locator('#editor-page')).toHaveAttribute('aria-label', copy['workbench.fixtureLabel'])
    await expect(page.locator('.browser')).toHaveAttribute('aria-label', copy['catalog.browserTitle'])
    await expect(page.locator('.fitting')).toHaveAttribute('aria-label', copy['slots.title'])
    await expect(page.locator('.inspector')).toHaveAttribute('aria-label', copy['workbench.inspectorLabel'])
    // Compare the exact legacy fallback; no replacement fixture taxonomy is introduced.
    const fallback = await page.evaluate(async () => {
      const path = '/src/lib/settings/language.svelte.ts'
      const { language } = await import(/* @vite-ignore */ path)
      return { expected: language.text('舰船装备'), branch: language.branch({ name: '舰船装备' }) }
    })
    expect(fallback.branch).toBe(fallback.expected)
    await expect(tree.locator('> details > summary').first()).toContainText(fallback.expected)
    await review(page, info, 'fixture')
    await harness(page)
    await search.fill('ready')
    const row = tree.locator('[data-id="587"]'), root = tree.locator('> details > summary').first()
    await expect(row).toBeVisible()
    await expect(row).toContainText(officialName(official.items[0]!.type.names, locale)!)
    await expect(root).toHaveText(officialName(official.items[0]!.type.categoryNames, locale)!)
    await expect(page.locator('#catalog-source')).toHaveText(copy['catalog.engineSource'])
    await row.focus(); await row.press('Shift+F10')
    await expect(page.getByRole('menuitem', { name: copy['catalog.install'], exact: true })).toBeFocused()
    await review(page, info, 'menu')
    await stable(async () => {
      await expect(page.getByRole('menuitem', { name: catalogs[alternate]['catalog.install'], exact: true })).toBeVisible()
      await expect(root).toHaveText(officialName(official.items[0]!.type.categoryNames, alternate)!)
    })
    await page.keyboard.press('Escape'); await expect(row).toBeFocused()
    for (const kind of ['unavailable', 'safe', 'unknown', 'available'] as const) {
      await page.evaluate(kind => { (window as unknown as { browserCapability: string }).browserCapability = kind }, kind)
      await row.click({ button: 'right' }); await page.getByRole('menuitem', { name: copy['catalog.rackCapability'], exact: true }).click()
      const key = kind === 'safe' ? 'catalog.engineInvalid' : kind === 'unknown' ? 'catalog.capabilityFailed'
        : kind === 'available' ? 'catalog.capabilityReceived' : 'catalog.capabilityUnavailable'
      const dialog = page.getByRole('dialog', { name: copy['catalog.noticeTitle'], exact: true })
      await expect(dialog).toContainText(kind === 'safe' ? t(locale, key, { code: 'ENGINE_SCHEMA' }) : copy[key])
      await expect(dialog).not.toContainText('SECRET')
      if (kind === 'unavailable') await expect(dialog).not.toContainText(copy['catalog.unavailable'])
      await review(page, info, 'capability-' + kind)
      if (kind === 'unavailable' || kind === 'safe') {
        await stable(async () => {
          await expect(page.locator('#catalog-notice-title')).toHaveText(catalogs[alternate]['catalog.noticeTitle'])
          await expect(page.getByRole('dialog')).toContainText(kind === 'safe'
            ? t(alternate, 'catalog.engineInvalid', { code: 'ENGINE_SCHEMA' }) : catalogs[alternate]['catalog.capabilityUnavailable'])
        })
      }
      await page.keyboard.press('Escape'); await expect(row).toBeFocused()
    }
    await row.click({ button: 'right' }); await page.getByRole('menuitem', { name: copy['catalog.filterCategory'], exact: true }).click()
    await expect(page.locator('#filter')).toContainText(officialName(official.items[0]!.type.categoryNames, locale)!)
    await expect(search).toBeFocused()
    await expect(tree).toHaveAttribute('aria-busy', 'false')
    await stable(async () => { await expect(page.locator('#filter')).toContainText(officialName(official.items[0]!.type.categoryNames, alternate)!) })
    await review(page, info, 'path-filter')
    await page.getByRole('button', { name: copy['catalog.clearFilter'], exact: true }).click()
    for (const filter of [{ rack: 'high', index: 0 }, { moduleTypeId: 2889 }, { bay: 'drone' }, { bay: 'cargo' }]) {
      await page.evaluate(async filter => {
        const path = '/src/lib/workbench/store.svelte.ts'
        const { workbench } = await import(/* @vite-ignore */ path)
        workbench.catalogFilter = filter
      }, filter)
      await expect(tree).toHaveAttribute('aria-busy', 'false')
      const label = 'rack' in filter ? t(locale, 'catalog.rackFilter', { rack: copy['slots.high'], index: 1 })
        : 'moduleTypeId' in filter ? t(locale, 'catalog.chargeFilter', { typeId: String(filter.moduleTypeId) })
        : filter.bay === 'drone' ? copy['catalog.droneFilter'] : copy['slots.cargoBay']
      await expect(page.locator('#filter button')).toHaveText(t(locale, 'catalog.filterButton', { filter: label }))
      await review(page, info, 'filter-' + Object.keys(filter)[0] + ('bay' in filter ? filter.bay : ''))
      if ('rack' in filter) await stable(async () => { await expect(page.locator('#filter button')).toHaveAttribute('aria-label', catalogs[alternate]['catalog.clearFilter']) })
      await page.getByRole('button', { name: copy['catalog.clearFilter'], exact: true }).click()
      await expect(tree).toHaveAttribute('aria-busy', 'false')
    }
    for (const mode of ['english', 'missing'] as const) {
      await search.fill(mode)
      await expect(root).toHaveText(mode === 'english' ? official.items[0]!.type.categoryNames.en : copy['catalog.metadataUnavailable'])
    }
    await search.fill('ready'); await expect(row).toBeVisible()
    await page.evaluate(() => { (window as unknown as { browserFailPage: boolean }).browserFailPage = true })
    await page.locator('.load-more').click()
    await expect(tree.locator('[role="status"]')).toHaveText(t(locale, 'catalog.engineTimeout', { code: 'ENGINE_TIMEOUT' }))
    await expect(row).toBeVisible(); await expect(page.locator('#count')).toHaveText(t(locale, 'catalog.itemCount', { count: 2 }))
    await review(page, info, 'page-error')
    await stable(async () => { await expect(tree.locator('[role="status"]')).toHaveText(t(alternate, 'catalog.engineTimeout', { code: 'ENGINE_TIMEOUT' })) })
    await page.locator('.load-more').click(); await expect(tree.locator('.item')).toHaveCount(2)
    await expect(tree.locator('[role="status"]')).toHaveCount(0)
    const offsets = await page.evaluate(() => (window as unknown as { browserCalls: { search: { query: string; offset?: number }[] } }).browserCalls.search.filter(call => call.query === 'ready').slice(-3).map(call => call.offset ?? 0))
    expect(offsets).toEqual([0, 1, 1])
    await search.fill('partial'); await expect(tree.locator('[role="status"]')).toHaveText(copy['catalog.noLoadedMatches'])
    await expect(page.locator('#count')).toHaveText(t(locale, 'catalog.loadedItemCount', { count: 0 }))
    await review(page, info, 'partial-empty-page')
    await page.locator('.load-more').click(); await expect(tree.locator('.item')).toHaveCount(1)
    await expect(page.locator('#count')).toHaveText(t(locale, 'catalog.itemCount', { count: 1 }))
    for (const mode of ['unknown', 'safe', 'unavailable', 'empty'] as const) {
      await search.fill(mode)
      const key = mode === 'unknown' ? 'catalog.searchFailed' : mode === 'safe' ? 'catalog.engineTimeout'
        : mode === 'unavailable' ? 'catalog.unavailable' : 'catalog.noMatches'
      await expect(tree.locator('[role="status"]')).toHaveText(mode === 'safe' ? t(locale, key, { code: 'ENGINE_TIMEOUT' }) : copy[key])
      await expect(tree).not.toContainText('SECRET')
      await review(page, info, 'search-' + mode)
      if (mode === 'unknown' || mode === 'safe') {
        await stable(async () => { await expect(tree.locator('[role="status"]')).toHaveText(mode === 'safe' ? t(alternate, key, { code: 'ENGINE_TIMEOUT' }) : catalogs[alternate][key]) })
      }
    }
    await search.fill('loading'); await expect(tree.locator('[role="status"]')).toHaveText(copy['catalog.loading'])
    await expect.poll(() => page.evaluate(() => typeof (window as unknown as { releaseBrowser?: unknown }).releaseBrowser)).toBe('function')
    await review(page, info, 'loading')
    await stable(async () => { await expect(tree.locator('[role="status"]')).toHaveText(catalogs[alternate]['catalog.loading']) })
    await page.evaluate(() => { (window as unknown as { releaseBrowser: () => void }).releaseBrowser() })
    await expect(row).toBeVisible()
    await page.getByRole('button', { name: copy['catalog.abyssEntry'], exact: true }).click()
    await expect(page.getByRole('dialog')).toContainText(copy['catalog.abyssUnavailable'])
    await review(page, info, 'abyss')
    await stable(async () => { await expect(page.getByRole('dialog')).toContainText(catalogs[alternate]['catalog.abyssUnavailable']) })
    await page.keyboard.press('Escape')
    await expect(page.locator('#editor-page h1')).toHaveText('設定 {name} <b>$&')
  })
}
