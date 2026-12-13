import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { catalogs, t } from '../../src/lib/i18n/keyed/messages'
import { languages, type Language } from '../../src/lib/i18n/languages'
import official from '../../src/lib/catalog/official-test-fixture.json' with { type: 'json' }
import { officialName } from '../../src/lib/catalog/localization'
import type { CatalogQuery } from '../../src/lib/catalog/types'
import hullCompanion from '../../src/lib/library/hull-names.dev.json' with { type: 'json' }
import hullCatalog from '../../src/lib/library/catalog.json' with { type: 'json' }
import type { HostNames } from '../../src/lib/catalog/metadata'

const hullNames: Readonly<Record<string, HostNames>> = hullCompanion.namesByTypeId
declare global {
  interface Window {
    libraryNameProbe: { seen: Array<{ englishName:string; mapped:boolean }>; calls:Record<string,number>; restore:() => void }
  }
}

async function setLocale(page: Page, locale: Language) {
  await page.evaluate(async value => {
    const path = '/src/lib/settings/language.svelte.ts'
    const { language } = await import(/* @vite-ignore */ path)
    language.set(value)
    const svelte = '/node_modules/svelte/src/index-client.js'
    await (await import(/* @vite-ignore */ svelte)).tick()
    await new Promise<void>(resolve => setTimeout(resolve, 0))
  }, locale)
  await expect(page.locator('html')).toHaveAttribute('lang', locale)
}

async function retained(page: Page) {
  return page.evaluate(async () => {
    const modelPath = '/src/lib/library/model.ts', personalPath = '/src/lib/library/personal.svelte.ts'
    const languagePath = '/src/lib/settings/language.svelte.ts'
    const storePath = '/src/lib/workbench/store.svelte.ts'
    const model = await import(/* @vite-ignore */ modelPath)
    const { personalLibrary } = await import(/* @vite-ignore */ personalPath)
    const { workbench } = await import(/* @vite-ignore */ storePath)
    const { t: message } = await import(/* @vite-ignore */ languagePath)
    const storage = { ...localStorage }; delete storage['fitlab-language']
    return JSON.stringify({ tree: model.libraryTree, fits: model.exampleFits, catalog: model.exampleCatalog,
      personal: personalLibrary.fits, selectedId: personalLibrary.selectedId, error: personalLibrary.error,
      snapshot: workbench.snapshot(), input: workbench.input, past: workbench.past, future: workbench.future,
      storage, calls: (window as unknown as { libraryCalls: unknown }).libraryCalls,
      filter: [...document.querySelectorAll('#library-nav button[aria-pressed="true"]')].map(button => button.getAttribute('data-library-filter')),
      query: (document.querySelector('#library-search') as HTMLInputElement).value,
      tagQuery: (document.querySelector('.library-tag-picker input') as HTMLInputElement).value,
      tags: [...document.querySelectorAll('.filter-tag > span')].map(tag => tag.textContent === message('library.untagged') ? model.UNTAGGED : tag.textContent),
      rows: [...document.querySelectorAll('.library-row')].map(row => row.getAttribute('data-fit-id')) })
  })
}

async function noOverflow(root: Locator) {
  expect(await root.evaluate(root => {
    const bounds = root.getBoundingClientRect(), failures: string[] = []
    for (const element of [root, ...root.querySelectorAll('*')]) {
      if (!(element instanceof HTMLElement) || !element.checkVisibility({ checkVisibilityCSS: true })) continue
      const rect = element.getBoundingClientRect(), style = getComputedStyle(element)
      // Old style.css:317 deliberately makes notes a three-line preview, not
      // an independent scroll surface. Validate that contract positively;
      // other Library copy must still remain unclipped in every locale.
      const notesPreview = element.matches('.library-fit-notes')
      if (notesPreview && (style.webkitLineClamp !== '3' || style.webkitBoxOrient !== 'vertical' ||
        style.overflowX !== 'hidden' || style.overflowY !== 'hidden' ||
        rect.height > parseFloat(style.lineHeight) * 3 || element.title !== element.textContent)) {
        failures.push('invalid full-text notes preview: ' + element.className)
      }
      if (element.clientWidth && element.scrollWidth > element.clientWidth) failures.push('scroll: ' + (element.id || element.className))
      if (rect.left < bounds.left || rect.right > bounds.right) failures.push('bounds: ' + element.className)
      if (style.textOverflow === 'ellipsis' || !notesPreview && style.webkitLineClamp !== 'none') failures.push('clamp: ' + element.className)
      if (element instanceof HTMLInputElement) {
        const context = document.createElement('canvas').getContext('2d')!; context.font = style.font
        const width = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
        if (context.measureText(element.value || element.placeholder).width > width) failures.push('input: ' + element.getAttribute('aria-label'))
      }
      for (const child of element.childNodes) {
        if (child.nodeType !== Node.TEXT_NODE || !child.textContent?.trim()) continue
        if (!notesPreview && (['hidden', 'clip'].includes(style.overflowX) || ['hidden', 'clip'].includes(style.overflowY))) failures.push('mask: ' + element.className)
        const range = document.createRange(); range.selectNodeContents(child)
        for (const text of range.getClientRects()) {
          if (text.left < rect.left || text.right > rect.right || text.left < bounds.left || text.right > bounds.right) failures.push('text: ' + child.textContent)
        }
      }
    }
    return failures
  }), 'strict zero horizontal overflow; exact old notes preview and no other clipping, ellipsis or masks').toEqual([])
}

test('Library overflow guard rejects incorrect notes previews and unrelated clipping', async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'New GUI preview contract only')
  await page.goto('/#library')
  const root = page.locator('#library-page')
  await expect(root).toBeVisible()
  await noOverflow(root)
  for (const mode of ['wrong-clamp', 'nested-scroll', 'truncated-title', 'other-clipping']) {
    await root.evaluate((root, mode) => {
      const notes = root.querySelector<HTMLElement>('.library-fit-notes')!, heading = root.querySelector<HTMLElement>('h1')!
      notes.removeAttribute('style'); notes.title = notes.textContent ?? ''; heading.removeAttribute('style')
      if (mode === 'wrong-clamp') notes.style.webkitLineClamp = '2'
      if (mode === 'nested-scroll') notes.style.overflowY = 'auto'
      if (mode === 'truncated-title') notes.title = 'Truncated synthetic title'
      if (mode === 'other-clipping') heading.style.overflow = 'hidden'
    }, mode)
    await expect(noOverflow(root)).rejects.toThrow(mode === 'other-clipping' ? 'mask:' : 'invalid full-text notes preview:')
  }
})

async function review(page: Page, info: TestInfo, state: string) {
  await noOverflow(page.locator('#library-page'))
  const path = info.outputPath('settings-library-' + state + '.png')
  await page.screenshot({ path }); await info.attach(state, { path, contentType: 'image/png' })
}

async function realDevHullNames(page: Page, locale: Language) {
  const before = await retained(page)
  const longest = Number(Object.entries(hullNames).sort((a,b) =>
    officialName(b[1],locale)!.length - officialName(a[1],locale)!.length)[0]![0])
  const samples = [...new Set([582,670,22448,91174,longest])].map(id => hullCatalog.find(hull => hull.id === id)!)
  await page.evaluate(async ids => {
    const personalPath = '/src/lib/library/personal.svelte.ts', languagePath = '/src/lib/settings/language.svelte.ts'
    const adapterPath = '/src/lib/catalog/adapter.ts', storePath = '/src/lib/workbench/store.svelte.ts', providerPath = '/src/lib/providers/client.ts'
    const { personalLibrary } = await import(/* @vite-ignore */ personalPath)
    const { language } = await import(/* @vite-ignore */ languagePath)
    const { defaultCatalogClient: client } = await import(/* @vite-ignore */ adapterPath)
    const { workbench } = await import(/* @vite-ignore */ storePath)
    const { providerClient } = await import(/* @vite-ignore */ providerPath)
    const originalFits = personalLibrary.fits, item = language.item.bind(language)
    const expanded = localStorage.getItem('fitlab.examples.library-expanded')
    const restores: Array<() => void> = []
    const probe = window.libraryNameProbe = { seen:[],calls:{},restore:() => {} } as Window['libraryNameProbe']
    language.item = (value: { name:string; englishName:string; names?:HostNames }) => {
      probe.seen.push({ englishName:value.englishName,mapped:Object.hasOwn(value,'names') })
      return item(value)
    }
    // Observe real clients without injecting name maps or changing any result.
    const observe = (target: Record<string, (...args: unknown[]) => unknown>, method: string) => {
      const original = target[method]!
      target[method] = (...args: unknown[]) => {
        probe.calls[method] = (probe.calls[method] ?? 0)+1
        return original.apply(target,args)
      }
      restores.push(() => { target[method] = original })
    }
    for (const method of ['search','type','layout','rack','charges','requirements']) observe(client,method)
    observe(providerClient,'quote'); observe(workbench.engineClient,'evaluateFit')
    probe.restore = () => {
      language.item = item; restores.forEach(restore => restore()); personalLibrary.fits = originalFits
      if (expanded === null) localStorage.removeItem('fitlab.examples.library-expanded')
      else localStorage.setItem('fitlab.examples.library-expanded',expanded)
    }
    // Synthetic public rows only; the committed non-personal fixture and all saves stay untouched.
    personalLibrary.fits = ids.map(id => ({ id:`hull-projection-${id}`,name:'Opaque {name} <b>$&',characterName:'Pilot {name}',
      notes:'Opaque notes',tags:[],request:{ hullTypeId:id,modules:[],drones:[],cargo:[] },revision:1,updatedAt:'2026-10-01T00:00:00Z' }))
  },samples.map(hull => hull.id))
  const opened: string[] = []
  for (const hull of samples) for (let depth = 1; depth <= hull.path.length; depth++) {
    const key = JSON.stringify(hull.path.slice(0,depth))
    const branch = page.locator(`[data-library-filter=${JSON.stringify('g:'+key)}]`)
    if (await branch.getAttribute('aria-expanded') === 'false') { await branch.click(); opened.push(key) }
  }
  await page.locator('[data-library-filter=""]').click()
  const expected = async (hull: typeof samples[number], value: Language) => hullNames[hull.id]
    ? officialName(hullNames[hull.id],value)!
    : page.evaluate(async ({ hull,value }) => {
      const path = '/src/lib/i18n/translator.ts'
      const { gameName } = await import(/* @vite-ignore */ path)
      return gameName(hull.name,hull.en,value)
    },{ hull,value })
  const assertNames = async (value: Language) => {
    for (const hull of samples) {
      const text = await expected(hull,value)
      await expect(page.locator(`[data-library-filter="h:${hull.id}"] > span`)).toHaveText(text)
      await expect(page.locator(`[data-fit-id="hull-projection-${hull.id}"] .library-fit-identity > small`)).toContainText(text)
    }
    await noOverflow(page.locator('#library-page'))
  }
  await assertNames(locale)
  const seen = await page.evaluate(() => window.libraryNameProbe.seen)
  for (const hull of samples) expect(seen.some(item => item.englishName === hull.en && item.mapped === !!hullNames[hull.id])).toBe(true)
  for (const id of [670,22448,91174]) expect(seen.some(item => item.englishName === hullCatalog.find(hull => hull.id === id)!.en && item.mapped)).toBe(false)
  const calls = await page.evaluate(() => window.libraryNameProbe.calls)
  const search = page.locator('#library-search')
  for (const query of ['582', '<b>$& 矮脚鸡级', ...Object.values(hullNames[582]!),officialName(hullNames[582],'zh-TW')!]) {
    await search.fill(query)
    await expect(page.locator('.library-row')).toHaveCount(1)
    await expect(page.locator('[data-fit-id="hull-projection-582"]')).toBeVisible()
  }
  // Locale switching cannot change query/results, canonical state, expansion or any client calls.
  const searched = await retained(page), alternate: Language = locale === 'de' ? 'ru' : 'de'
  await setLocale(page,alternate)
  await expect(page.locator('.library-row')).toHaveCount(1)
  expect(await retained(page)).toBe(searched)
  await setLocale(page,locale); expect(await retained(page)).toBe(searched)
  await search.fill('')
  await assertNames(locale)
  expect(await page.evaluate(() => window.libraryNameProbe.calls)).toEqual(calls)
  // Restore the exact original fixture state before the unchanged evidence matrix.
  for (const key of opened.reverse()) await page.locator(`[data-library-filter=${JSON.stringify('g:'+key)}]`).click()
  await page.locator('[data-library-filter=""]').click()
  await page.evaluate(() => { window.libraryNameProbe.restore(); document.querySelector('.library-tree-scroll')!.scrollTop = 0 })
  await expect(page.locator('.library-row')).toHaveCount(1)
  expect(await retained(page)).toBe(before)
}

async function syntheticHost(page: Page) {
  await page.addInitScript(fixture => {
    // Public synthetic presentation only, never a live calculation/save claim.
    const controls = window as unknown as { libraryCalls: { type: number[]; modelType: number[]; search: number; list: number; save: number; select: number }; releaseLibrary: () => void }
    controls.libraryCalls = { type: [], modelType: [], search: 0, list: 0, save: 0, select: 0 }
    const ok = (result: unknown) => ({ ok: true, result })
    const categories = [...new Set(fixture.items.map(item => item.type.categoryId))].map(categoryId => ({ categoryId,
      groups: fixture.items.filter(item => item.type.categoryId === categoryId).map(item => ({ groupId: item.type.groupId, name: item.groupName, published: true })) }))
    Object.assign(window, { fitlabEngine: {
      engineInfo: async () => ok({ schemaVersion: 'fit-eval-v1', engineVersion: 'public-test-only', dataBuild: fixture.dataBuild,
        dataSourceSha256: fixture.dataSourceSha256, unsupported: [], categories }),
      catalogType: async ({ typeId }: { typeId: number }) => {
        controls.libraryCalls.type.push(typeId)
        if (typeId === 587) await new Promise<void>(resolve => { controls.releaseLibrary = resolve })
        const entry = fixture.items.find(item => item.type.typeId === typeId)
        return entry ? ok(entry) : { ok: false, error: { code: 'ENGINE_UNAVAILABLE', message: 'synthetic unavailable' } }
      },
      searchCatalog: async () => { controls.libraryCalls.search++; return ok({ total: 0, offset: 0, types: [] }) },
    } })
  }, official)
  await page.reload()
  await expect.poll(() => page.evaluate(() => (window as unknown as { libraryCalls: { type: number[] } }).libraryCalls.type)).toEqual([587])
  await page.evaluate(async () => {
    const path = '/src/lib/library/personal.svelte.ts'
    const { personalLibrary } = await import(/* @vite-ignore */ path)
    const controls = window as unknown as { libraryCalls: { modelType: number[]; search: number; list: number; save: number; select: number } }
    const adapter = '/src/lib/catalog/adapter.ts'
    const { defaultCatalogClient: client } = await import(/* @vite-ignore */ adapter)
    const type = client.type.bind(client), search = client.search.bind(client)
    client.type = (id: number) => { controls.libraryCalls.modelType.push(id); return type(id) }
    client.search = (request: CatalogQuery) => { controls.libraryCalls.search++; return search(request) }
    personalLibrary.load = async () => { controls.libraryCalls.list++; return false }
    personalLibrary.save = async () => { controls.libraryCalls.save++; return false }
    personalLibrary.select = async () => { controls.libraryCalls.select++; return false }
  })
}

test('removing a Library filter chip dismisses the picker without changing the fitting selection', async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'Library interaction only')
  const locale = 'en', hull = hullCatalog.find(hull => hull.id === 587)!
  await page.addInitScript(keys => {
    localStorage.setItem('fitlab-language', 'en')
    localStorage.setItem('fitlab.examples.library-expanded', JSON.stringify(keys))
  }, hull.path.map((_, i) => JSON.stringify(hull.path.slice(0, i + 1))))
  await page.route('https://images.evetech.net/**', route => route.abort())
  await page.goto('/#library')
  await page.evaluate(async () => {
    const path = '/src/lib/library/personal.svelte.ts'
    const { personalLibrary } = await import(/* @vite-ignore */ path)
    const fit = (suffix: string, tags: string[], hullTypeId = 587, name = `Scoped ${suffix}`) => ({
      id: `personal-${suffix}`, name, tags, characterName: '', notes: '', revision: 1, updatedAt: '2026-10-01T00:00:00Z',
      request: { hullTypeId, modules: [], drones: [], cargo: [] },
    })
    personalLibrary.fits = [fit('both', ['Keep', 'Remove']), fit('keep', ['Keep']), fit('untagged', []),
      fit('other-hull', ['Outside'], 582), fit('other-name', ['Keep'], 587, 'Unmatched')]
    personalLibrary.selectedId = 'personal-both'
  })
  const scope = page.locator('[data-library-filter="h:587"]'), search = page.locator('#library-search')
  const add = page.getByRole('button', { name: t(locale, 'library.addTag'), exact: true })
  const picker = page.locator('.library-tag-picker'), query = picker.locator('input')
  const choice = (name: string) => picker.locator('button').filter({ has: page.getByText(name, { exact: true }) })
  const chip = (tag: string) => page.getByRole('button', { name: t(locale, 'library.removeTag', { tag }), exact: true })
  const assertDismissed = async () => {
    await expect(picker).toBeHidden()
    await expect(add).toHaveAttribute('aria-expanded', 'false')
    await expect(add).toBeFocused()
  }

  await scope.click(); await search.fill('Scoped')
  await add.click(); await choice('Keep').click()
  await add.click(); await choice('Remove').click()
  await expect(page.locator('.library-row')).toHaveCount(1)
  await expect(page.locator('[data-fit-id="personal-both"]')).toBeVisible()
  await add.click(); await expect(add).toHaveAttribute('aria-expanded', 'true'); await query.fill('not a tag')
  const beforeClick = JSON.parse(await retained(page))
  await chip('Remove').click()
  await assertDismissed()
  expect(JSON.parse(await retained(page))).toEqual({ ...beforeClick, tags: ['Keep'], rows: ['personal-both', 'personal-keep'] })

  await add.press('Enter'); await expect(query).toBeFocused(); await expect(query).toHaveValue('')
  await expect(choice('Remove')).toBeVisible()
  await expect(choice('Keep')).toHaveCount(0)
  await expect(choice('Outside')).toHaveCount(0)
  const untagged = t(locale, 'library.untagged')
  await choice(untagged).click()
  await expect(page.locator('.library-row')).toHaveCount(1)
  await expect(page.locator('[data-fit-id="personal-untagged"]')).toBeVisible()
  await add.press('Enter'); await expect(query).toBeFocused()
  await page.keyboard.press('Shift+Tab'); await expect(add).toBeFocused()
  await page.keyboard.press('Shift+Tab'); await expect(chip(untagged)).toBeFocused()
  const beforeKey = JSON.parse(await retained(page))
  await page.keyboard.press('Enter')
  await assertDismissed()
  expect(JSON.parse(await retained(page))).toEqual({ ...beforeKey, tags: [], rows: ['personal-both', 'personal-keep', 'personal-untagged'] })
})

for (const locale of Object.keys(languages) as Language[]) for (const theme of ['dark', 'light']) {
  test(`Library keyed presentation and canonical state ${locale} ${theme}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Library migration only')
    test.setTimeout(60000)
    await page.addInitScript(({ locale, theme }) => {
      localStorage.setItem('fitlab-language', locale); localStorage.setItem('fitlab.theme', theme)
    }, { locale, theme })
    await page.route('https://images.evetech.net/**', route => route.abort())
    await page.goto('/#library')
    await realDevHullNames(page,locale)
    const copy = catalogs[locale], alternate: Language = locale === 'de' ? 'ru' : 'de'
    const root = page.locator('#library-page'), search = page.locator('#library-search')
    const picker = page.locator('.library-tag-picker'), add = page.locator('.add-filter-tag')
    const stable = async (assertions: () => Promise<void>) => {
      const before = await retained(page)
      await setLocale(page, alternate); await assertions(); await noOverflow(root)
      expect(await retained(page)).toBe(before)
      await setLocale(page, locale); expect(await retained(page)).toBe(before)
    }
    await expect(root).toHaveAttribute('aria-label', copy['library.fixtureLabel'])
    await expect(page.locator('.library-heading h1')).toHaveText(copy['shell.library'])
    await expect(page.locator('.library-heading small')).toHaveText(copy['library.kicker'])
    await expect(page.locator('.library-nav-heading')).toHaveText(copy['library.categories'])
    await expect(page.locator('#library-nav')).toHaveAttribute('aria-label', copy['library.categories'])
    await expect(search).toHaveAttribute('aria-label', copy['library.searchLabel'])
    await expect(search).toHaveAttribute('placeholder', copy['library.searchPlaceholder'])
    await expect(page.locator('.library-tree-scroll')).toHaveAttribute('aria-label', copy['library.treeLabel'])
    await expect(page.locator('.library-results')).toHaveAttribute('aria-label', copy['library.resultsLabel'])
    await expect(page.locator('#library-count')).toHaveText(t(locale, 'library.fitCount', { visible: 1, count: 1 }))
    await expect(page.locator('#import-fit-image')).toHaveAttribute('aria-label', copy['library.importImage'])
    await expect(page.locator('#import-fit-image')).toHaveAttribute('title', copy['library.scanHint'])
    await expect(page.locator('.library-tag-caption')).toHaveText(copy['library.tagFilter'])
    await expect(page.locator('.filter-tag-placeholder')).toHaveText(copy['library.anyTag'])
    await expect(page.locator('[data-library-filter=""] > span')).toHaveText(copy['library.allFits'])
    await expect(page.locator('.library-fit-price small')).toHaveText(copy['library.referencePrice'])
    await expect(page.locator('.library-fit-price b')).toHaveText(copy['fit.unavailable'])
    await expect(page.locator('.library-fit-price')).toHaveAttribute('title', copy['library.priceHint'])
    await review(page, info, 'fixture')
    await add.click()
    await expect(picker).toHaveAttribute('aria-label', copy['library.addTag'])
    await expect(picker.locator('input')).toHaveAttribute('aria-label', copy['library.searchTags'])
    await expect(picker.locator('input')).toHaveAttribute('placeholder', copy['library.tagPlaceholder'])
    await picker.locator('button').click()
    await expect(page.locator('.filter-tag button')).toHaveAttribute('aria-label', t(locale, 'library.removeTag', { tag: '参考' }))
    await add.click(); await expect(picker).toContainText(copy['library.noMoreTags'])
    await picker.locator('input').fill('missing'); await expect(picker).toContainText(copy['library.noMatchingTags'])
    await review(page, info, 'tags')
    await stable(async () => { await expect(picker).toContainText(catalogs[alternate]['library.noMatchingTags']) })
    await picker.locator('input').press('Escape'); await page.locator('.filter-tag button').click()
    await search.fill('missing'); await expect(page.locator('.library-empty')).toHaveText(copy['library.noMatches'])
    await review(page, info, 'empty')
    await stable(async () => { await expect(page.locator('.library-empty')).toHaveText(catalogs[alternate]['library.noMatches']) })
    await search.press('Escape'); await page.locator('.library-row').click()
    await page.evaluate(() => { location.hash = 'library' })
    await expect(root).toBeVisible()
    await stable(async () => {
      await expect(page.locator('.library-heading h1')).toHaveText(catalogs[alternate]['shell.library'])
      await expect(page.locator('.library-nav-heading')).toHaveText(catalogs[alternate]['library.categories'])
    })

    await page.evaluate(async () => {
      const path = '/src/lib/library/personal.svelte.ts'
      const { personalLibrary } = await import(/* @vite-ignore */ path)
      personalLibrary.fits = [{ id: 'personal-unknown', name: 'opaque {name} <b>$&', characterName: '', tags: [],
        notes: 'Opaque notes {notes} <b>$&\n'.repeat(5), request: { hullTypeId: 999999, modules: [], drones: [], cargo: [] },
        revision: 1, updatedAt: '2026-10-01T00:00:00Z' }]
    })
    const unknown = page.locator('[data-fit-id="personal-unknown"]')
    await expect(unknown).toContainText(copy['library.unknownHull'])
    await expect(unknown.locator('.library-fit-notes')).toHaveText('Opaque notes {notes} <b>$&\n'.repeat(5))
    await review(page, info, 'unknown-hull-notes')
    await stable(async () => { await expect(unknown).toContainText(catalogs[alternate]['library.unknownHull']) })

    await syntheticHost(page)
    // The merged bounded retry path exposes a truthful loading state while the
    // synthetic Host response is intentionally held; exhaustion is covered by
    // library-hull-lookup.spec.ts and transitions to the localized unavailable copy.
    await expect(page.locator('.library-fit-identity')).toContainText(t(locale, 'catalog.loading'))
    await review(page, info, 'loading')
    await stable(async () => { await expect(page.locator('.library-fit-identity')).toContainText(t(alternate, 'catalog.loading')) })
    await search.fill('587')
    await expect(page.locator('.library-row')).toHaveCount(0)
    await page.evaluate(() => { (window as unknown as { releaseLibrary: () => void }).releaseLibrary() })
    await expect(page.locator('.library-fit-identity')).toContainText(officialName(official.items[0]!.type.names, locale)!)
    await search.press('Escape')
    await stable(async () => { await expect(page.locator('.library-fit-identity')).toContainText(officialName(official.items[0]!.type.names, alternate)!) })
    // Search the actual displayed official name, without remote query expansion.
    // Restore the complete baseline before continuing the existing capture matrix.
    const beforeSearch = await retained(page)
    await search.fill('个人存档 参考')
    await expect(page.locator('.library-row')).toHaveCount(0)
    for (const query of ['58', '装配 Rifter 参考', '参考 固定视觉']) {
      await search.fill(query)
      await expect(page.locator('.library-row')).toHaveCount(1)
    }
    const displayedTraditional = officialName(official.items[0]!.type.names, 'zh-TW')!
    expect(displayedTraditional).not.toBe(official.items[0]!.type.names.zh)
    await setLocale(page, 'zh-TW')
    await expect(page.locator('.library-fit-identity')).toContainText(displayedTraditional)
    await search.fill(displayedTraditional)
    await expect(page.locator('.library-row')).toHaveCount(1)
    const searched = await retained(page)
    await setLocale(page, 'zh-TW') // no-locale control, same query/state/counters
    expect(await retained(page)).toBe(searched)
    for (const next of [alternate, locale, 'zh-TW'] as const) {
      await setLocale(page, next)
      await expect(search).toHaveValue(displayedTraditional)
      await expect(page.locator('.library-row')).toHaveCount(1)
      expect(await retained(page)).toBe(searched)
      await noOverflow(root)
    }
    await setLocale(page, locale)
    await search.fill('')
    await expect(page.locator('.library-row')).toHaveCount(1)
    expect(await retained(page)).toBe(beforeSearch)
    await page.evaluate(async () => {
      const path = '/src/lib/library/personal.svelte.ts'
      const { personalLibrary } = await import(/* @vite-ignore */ path)
      const row = (id: string, hullTypeId: number) => ({ id, name: 'opaque {name} <b>$&', characterName: '', notes: '', tags: [],
        request: { hullTypeId, modules: [], drones: [], cargo: [] }, revision: 1, updatedAt: '2026-10-01T00:00:00Z' })
      personalLibrary.fits = [row('personal-fallback', 999999), row('personal-english', 587)]
      personalLibrary.selectedId = 'personal-english'
      personalLibrary.error = { key: 'personal.failure', params: { code: 'LIBRARY_IPC' } }
    })
    await expect.poll(() => page.evaluate(() => (window as unknown as { libraryCalls: { type: number[] } }).libraryCalls.type)).toEqual([587, 999999])
    // Second metadata pass uses the retained official item; exercise its official English fallback.
    await page.evaluate(async () => {
      const path = '/src/lib/catalog/adapter.ts'
      const { defaultCatalogClient: client } = await import(/* @vite-ignore */ path)
      const original = client.type.bind(client)
      client.type = async (id: number) => {
        const result = await original(id)
        return result.status === 'available' ? { ...result, value: { ...result.value, names: { en: result.value.englishName } } } : result
      }
      const personalPath = '/src/lib/library/personal.svelte.ts'
      const { personalLibrary } = await import(/* @vite-ignore */ personalPath)
      personalLibrary.fits = [...personalLibrary.fits]
    })
    // Successful official metadata is retained across the personal-list update;
    // its locale-aware Host name remains the canonical presentation.
    await expect(page.locator('[data-fit-id="personal-english"]')).toContainText(officialName(official.items[0]!.type.names, locale)!)
    const fallback = page.locator('[data-fit-id="personal-fallback"]')
    await expect(fallback).toContainText(t(locale, 'catalog.itemUnavailable', { typeId: 999999 }))
    await expect(fallback).toContainText(copy['workbenchTitle.noSkills'])
    await expect(fallback.locator('.library-fit-notes')).toHaveText(copy['library.noNotes'])
    await expect(root.getByRole('alert')).toHaveText(t(locale, 'personal.failure', { code: 'LIBRARY_IPC' }))
    await review(page, info, 'fallbacks')
    await stable(async () => {
      await expect(fallback).toContainText(t(alternate, 'catalog.itemUnavailable', { typeId: 999999 }))
      await expect(fallback.locator('.library-fit-notes')).toHaveText(catalogs[alternate]['library.noNotes'])
      await expect(fallback).toContainText(catalogs[alternate]['workbenchTitle.noSkills'])
      await expect(page.locator('[data-fit-id="personal-english"]')).toContainText('Rifter')
    })
    await add.click(); await expect(picker).toContainText(copy['library.untagged'])
    await review(page, info, 'untagged'); await picker.locator('button').filter({ hasText: copy['library.untagged'] }).click()
    await expect(page.locator('.library-row')).toHaveCount(2)
    // Retain the sentinel, while only its label changes.
    await stable(async () => { await expect(page.locator('.filter-tag > span')).toHaveText(catalogs[alternate]['library.untagged']) })
    await page.locator('.filter-tag button').click()
    await page.locator('[data-library-filter=\'g:["舰船"]\']').click()
    await search.fill('Rifter')
    await expect(page.locator('.library-row')).toHaveCount(2)
    await stable(async () => { await expect(search).toHaveValue('Rifter') })
    await review(page, info, 'filtered')
    const calls = await page.evaluate(() => (window as unknown as { libraryCalls: { search: number; list: number; save: number; select: number } }).libraryCalls)
    expect(calls.search).toBe(0); expect(calls.list).toBe(0); expect(calls.save).toBe(0); expect(calls.select).toBe(0)
  })
}
