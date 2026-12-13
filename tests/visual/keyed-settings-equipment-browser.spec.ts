import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { catalogs, t } from '../../src/lib/i18n/keyed/messages'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { officialName } from '../../src/lib/catalog/localization'
import official from '../../src/lib/catalog/official-test-fixture.json' with { type: 'json' }
import { waitForCatalogIdle } from '../helpers/catalog-search'

// Two distinct admitted categories, with official names in every tested locale.
const material = official.items.find(entry => entry.type.typeId === 34)!
const moduleItem = official.items.find(entry => entry.type.typeId === 2889)!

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
  await page.evaluate(async ({ item, continuation }) => {
    const adapterPath = '/src/lib/catalog/adapter.ts', contractPath = '/src/lib/engine/host-contract.ts'
    const storePath = '/src/lib/workbench/store.svelte.ts'
    const { defaultCatalogClient: client } = await import(/* @vite-ignore */ adapterPath)
    const { HostClientError } = await import(/* @vite-ignore */ contractPath)
    const { workbench } = await import(/* @vite-ignore */ storePath)
    const controls = window as unknown as {
      browserCalls: { search: unknown[]; capability: string[]; edit: number; evaluate: number }
      browserPathReads: number
      browserFailPage: boolean; browserCapability: 'unavailable' | 'safe' | 'unknown' | 'available'
      releaseBrowser: () => void
    }
    controls.browserCalls = { search: [], capability: [], edit: 0, evaluate: 0 }
    controls.browserPathReads = 0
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
      if (request.query === 'accumulated' && request.filter) return { items: [], source: 'engine', total: 0 }
      const entry = request.query === 'accumulated' && offset ? continuation : item
      const names = request.query === 'english' ? { en: item.type.categoryNames.en }
        : request.query === 'missing' ? {} : entry.type.categoryNames
      const normalized = { typeId: entry.type.typeId + (request.query === 'accumulated' ? 0 : offset), name: entry.type.name, englishName: entry.type.name,
        categoryId: entry.type.categoryId, groupId: entry.type.groupId, names: entry.type.names,
        path: [`Category ${entry.type.categoryId}`, entry.groupName],
        get pathNames() { controls.browserPathReads++; return [names, entry.type.groupNames] } }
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
    const requestEdit = workbench.requestEquipmentEdit.bind(workbench)
    workbench.requestEquipmentEdit = (...args: Parameters<typeof requestEdit>) => { controls.browserCalls.edit++; return requestEdit(...args) }
    workbench.engineClient = { async evaluateFit() { controls.browserCalls.evaluate++; return { items: {}, stats: {}, issues: [] } } }
    workbench.fit = { ...workbench.fit, name: '設定 {name} <b>$&', notes: 'opaque {notes}', tags: ['タグ {tag}'] }
  }, { item: material, continuation: moduleItem })
}

test('accumulated official path maps survive paging and empty filters without effect churn', async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'Synthetic browser regression only')
  await page.addInitScript(() => { localStorage.setItem('fitlab-language', 'de') })
  await page.route('https://images.evetech.net/**', route => route.abort())
  await page.goto('/#library'); await page.locator('.library-row').first().click()
  await harness(page)
  const tree = page.locator('#tree')
  const settles = async () => {
    const reads = await page.evaluate(async () => {
      const path = '/node_modules/svelte/src/index-client.js'
      const { tick } = await import(/* @vite-ignore */ path)
      const controls = window as unknown as { browserPathReads: number }
      await tick()
      const before = controls.browserPathReads
      // Cross a task boundary as well as flushing effects: repeated self-merges must stop.
      await new Promise<void>(resolve => setTimeout(resolve, 0)); await tick()
      return { before, after: controls.browserPathReads }
    })
    expect(reads.before).toBeGreaterThan(0)
    // Two responses contain only three item visits in total; leave room for tree
    // derivation/proxy reads, but reject the hundreds of repeated self-merges.
    expect(reads.before).toBeLessThanOrEqual(32)
    expect(reads.after).toBe(reads.before)
  }
  await page.locator('#search').fill('accumulated')
  await expect(tree.locator('[data-id="34"]')).toBeVisible()
  await settles()
  const initialCalls = await page.evaluate(() => (window as unknown as {
    browserCalls: { edit: number; evaluate: number }
  }).browserCalls)
  await page.locator('.load-more').click()
  await expect(tree.locator('[data-id="2889"]')).toBeVisible()
  await expect(tree.locator('.item')).toHaveCount(2)
  await settles()
  for (const entry of [material, moduleItem]) {
    const path = [`Category ${entry.type.categoryId}`, entry.groupName]
    await page.evaluate(async path => {
      const storePath = '/src/lib/workbench/store.svelte.ts'
      const { workbench } = await import(/* @vite-ignore */ storePath)
      workbench.catalogFilter = { path }
    }, path)
    await expect(tree.locator('[role="status"]')).toHaveText(catalogs.de['catalog.noMatches'])
    await expect(tree.locator('.item')).toHaveCount(0)
    const label = (locale: Language) => t(locale, 'catalog.filterButton', { filter:
      [entry.type.categoryNames, entry.type.groupNames].map(names => officialName(names, locale)!).join(' / ') })
    await expect(page.locator('#filter button')).toHaveText(label('de'))
    await settles()
    const before = await retained(page)
    await setLocale(page, 'ru')
    await expect(page.locator('#filter button')).toHaveText(label('ru'))
    await settles()
    expect(await retained(page)).toBe(before)
    await setLocale(page, 'de')
    await expect(page.locator('#filter button')).toHaveText(label('de'))
    await settles()
    expect(await retained(page)).toBe(before)
  }
  const calls = await page.evaluate(() => (window as unknown as {
    browserCalls: { search: { query: string; offset?: number; filter?: unknown }[]; edit: number; evaluate: number }
  }).browserCalls)
  expect(calls.search.map(call => ({ query: call.query, offset: call.offset ?? 0, filter: call.filter ?? null }))).toEqual([
    { query: 'accumulated', offset: 0, filter: null },
    { query: 'accumulated', offset: 1, filter: null },
    ...[material, moduleItem].map(entry => ({ query: 'accumulated', offset: 0,
      filter: { path: [`Category ${entry.type.categoryId}`, entry.groupName] } })),
  ])
  expect(initialCalls.edit).toBe(0)
  expect(calls.edit).toBe(initialCalls.edit); expect(calls.evaluate).toBe(initialCalls.evaluate)
})

for (const locale of Object.keys(languages) as Language[]) for (const theme of ['dark', 'light'] as const) {
  test(`${locale} ${theme}: equipment browser retained presentation and strict overflow`, async ({ page }, info) => {
    test.setTimeout(120000)
    test.skip(info.project.name !== 'new', 'Review evidence only, never frozen references')
    await page.addInitScript(({ locale, theme }) => {
      localStorage.setItem('fitlab-language', locale); localStorage.setItem('fitlab.theme', theme)
    }, { locale, theme })
    await page.route('https://images.evetech.net/**', route => route.abort())
    await page.goto('/#library'); await page.locator('.library-row').first().click()
    await waitForCatalogIdle(page)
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
    await waitForCatalogIdle(page)
    const row = tree.locator('[data-id="34"]'), root = tree.locator('> details > summary').first()
    await expect(row).toBeVisible()
    await expect(row).toContainText(officialName(material.type.names, locale)!)
    await expect(root).toHaveText(officialName(material.type.categoryNames, locale)!)
    await expect(page.locator('#catalog-source')).toHaveText(copy['catalog.engineSource'])
    await row.focus(); await row.press('Shift+F10')
    await expect(page.getByRole('menuitem', { name: copy['catalog.install'], exact: true })).toBeFocused()
    await review(page, info, 'menu')
    await stable(async () => {
      await expect(page.getByRole('menuitem', { name: catalogs[alternate]['catalog.install'], exact: true })).toBeVisible()
      await expect(root).toHaveText(officialName(material.type.categoryNames, alternate)!)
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
    await expect(page.locator('#filter')).toContainText(officialName(material.type.categoryNames, locale)!)
    await expect(search).toBeFocused()
    await waitForCatalogIdle(page)
    await expect(tree).toHaveAttribute('aria-busy', 'false')
    await stable(async () => { await expect(page.locator('#filter')).toContainText(officialName(material.type.categoryNames, alternate)!) })
    await review(page, info, 'path-filter')
    await page.getByRole('button', { name: copy['catalog.clearFilter'], exact: true }).click()
    for (const filter of [{ rack: 'high', index: 0 }, { moduleTypeId: 2889 }, { bay: 'drone' }, { bay: 'cargo' }]) {
      await page.evaluate(async filter => {
        const path = '/src/lib/workbench/store.svelte.ts'
        const { workbench } = await import(/* @vite-ignore */ path)
        workbench.catalogFilter = filter
      }, filter)
      await waitForCatalogIdle(page)
      await expect(tree).toHaveAttribute('aria-busy', 'false')
      const label = 'rack' in filter ? t(locale, 'catalog.rackFilter', { rack: copy['slots.high'], index: 1 })
        : 'moduleTypeId' in filter ? t(locale, 'catalog.chargeFilter', { typeId: String(filter.moduleTypeId) })
        : filter.bay === 'drone' ? copy['catalog.droneFilter'] : copy['slots.cargoBay']
      await expect(page.locator('#filter button')).toHaveText(t(locale, 'catalog.filterButton', { filter: label }))
      await review(page, info, 'filter-' + Object.keys(filter)[0] + ('bay' in filter ? filter.bay : ''))
      if ('rack' in filter) await stable(async () => { await expect(page.locator('#filter button')).toHaveAttribute('aria-label', catalogs[alternate]['catalog.clearFilter']) })
      await page.getByRole('button', { name: copy['catalog.clearFilter'], exact: true }).click()
      await waitForCatalogIdle(page)
      await expect(tree).toHaveAttribute('aria-busy', 'false')
    }
    for (const mode of ['english', 'missing'] as const) {
      await search.fill(mode)
      await waitForCatalogIdle(page)
      await expect(root).toHaveText(mode === 'english' ? material.type.categoryNames.en : copy['catalog.metadataUnavailable'])
    }
    await search.fill('ready'); await waitForCatalogIdle(page); await expect(row).toBeVisible()
    await page.evaluate(() => { (window as unknown as { browserFailPage: boolean }).browserFailPage = true })
    await page.locator('.load-more').click()
    await expect(tree.locator('[role="status"]')).toHaveText(t(locale, 'catalog.engineTimeout', { code: 'ENGINE_TIMEOUT' }))
    await expect(row).toBeVisible(); await expect(page.locator('#count')).toHaveText(t(locale, 'catalog.loadedItemCount', { count: 1 }))
    await review(page, info, 'page-error')
    await stable(async () => { await expect(tree.locator('[role="status"]')).toHaveText(t(alternate, 'catalog.engineTimeout', { code: 'ENGINE_TIMEOUT' })) })
    await page.locator('.load-more').click(); await expect(tree.locator('.item')).toHaveCount(2)
    await expect(tree.locator('[role="status"]')).toHaveCount(0)
    const offsets = await page.evaluate(() => (window as unknown as { browserCalls: { search: { query: string; offset?: number }[] } }).browserCalls.search.filter(call => call.query === 'ready').slice(-3).map(call => call.offset ?? 0))
    expect(offsets).toEqual([0, 1, 1])
    await search.fill('partial'); await waitForCatalogIdle(page); await expect(tree.locator('[role="status"]')).toHaveText(copy['catalog.noLoadedMatches'])
    await expect(page.locator('#count')).toHaveText(t(locale, 'catalog.loadedItemCount', { count: 0 }))
    await review(page, info, 'partial-empty-page')
    await page.locator('.load-more').click(); await expect(tree.locator('.item')).toHaveCount(1)
    await expect(page.locator('#count')).toHaveText(t(locale, 'catalog.itemCount', { count: 1 }))
    for (const mode of ['unknown', 'safe', 'unavailable', 'empty'] as const) {
      await search.fill(mode)
      await waitForCatalogIdle(page)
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
