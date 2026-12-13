import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { catalogs, t } from '../../src/lib/i18n/keyed/messages'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { officialName } from '../../src/lib/catalog/localization'
import fixture from '../../reference/fixture.json' with { type: 'json' }
import official from '../../src/lib/catalog/official-test-fixture.json' with { type: 'json' }
import type { CatalogItem } from '../../src/lib/catalog/types'
import type { HostNames } from '../../src/lib/catalog/metadata'
import companion from '../../src/lib/library/hull-names.dev.json' with { type: 'json' }
import canonical from '../../src/lib/library/catalog.json' with { type: 'json' }
import directUnits from '../../src/lib/workbench/direct-stat-units.fixture.json' with { type: 'json' }

const devNames: Readonly<Record<string, HostNames>> = companion.namesByTypeId
const longestByLocale = new Map((Object.keys(languages) as Language[]).map(locale => [locale,
  Number(Object.entries(devNames).sort((a, b) =>
    officialName(b[1], locale)!.length - officialName(a[1], locale)!.length)[0]![0]),
]))
declare global {
  interface Window {
    inspectorNameProbe: {
      seen: Array<{ englishName: string; mapped: boolean; names?: HostNames }>
      calls: Record<string, number>
      marker: boolean
      restore: () => void
    }
  }
}

const hull: CatalogItem = { ...official.items[0]!.type, englishName: official.items[0]!.type.name, path: [],
  attributes: official.items[0]!.attributes as CatalogItem['attributes'],
  attributeInfo: { ...official.items[0]!.attributeInfo, ...Object.fromEntries(directUnits.samples.map(sample => [sample.id,
    { name: sample.name, displayName: {}, unitId: sample.unitId, unit: { displayName: sample.unitNames } }])) } as CatalogItem['attributeInfo'] }
const speedNames = hull.attributeInfo![37]!.unit!.displayName
const resourceSamples = [{ key: 'cpu', id: 48, used: 12.5, total: 130 }, { key: 'pg', id: 11, used: 0, total: 41 }] as const
const resourceText = (locale: Language, sample: typeof resourceSamples[number], english = false) => t(locale, 'fit.meter', {
  used: new Intl.NumberFormat(locale).format(sample.used), total: new Intl.NumberFormat(locale).format(sample.total),
  unit: english ? hull.attributeInfo![sample.id]!.unit!.displayName.en!
    : officialName(hull.attributeInfo![sample.id]!.unit!.displayName, locale)!,
})

async function setLocale(page: Page, locale: Language) {
  await page.evaluate(async locale => {
    const path = '/src/lib/settings/language.svelte.ts'
    const { language } = await import(/* @vite-ignore */ path)
    language.set(locale)
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  }, locale)
  await expect(page.locator('html')).toHaveAttribute('lang', locale)
}

async function state(page: Page): Promise<string>
async function state(page: Page, probe: 'dev'): Promise<{ state: string; calls: Record<string, number> }>
async function state(page: Page, probe: 'host'): Promise<{ state: string; calls: number }>
async function state(page: Page, probe?: 'dev' | 'host') {
  return page.evaluate(async probe => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const storage = { ...localStorage }; delete storage['fitlab-language']
    const state = JSON.stringify({ snapshot: workbench.snapshot(), input: workbench.input,
      past: workbench.past, future: workbench.future, message: workbench.message, save: workbench.saveLabel,
      evaluation: workbench.evaluation, storage, calls: (window as unknown as { inspectorCalls: number }).inspectorCalls,
      catalogCalls: (window as unknown as { inspectorCatalogCalls: number }).inspectorCatalogCalls })
    if (probe === 'dev') return { state, calls: window.inspectorNameProbe.calls }
    if (probe === 'host') return { state, calls: (window as unknown as { nameRequests: number }).nameRequests }
    return state
  }, probe)
}

async function noOverflow(root: Locator) {
  const failures = await root.evaluate(root => {
    const bounds = root.getBoundingClientRect(), failures: string[] = []
    for (const element of [root, ...root.querySelectorAll('*')]) {
      if (!(element instanceof HTMLElement) || !element.checkVisibility({ checkVisibilityCSS: true })) continue
      const rect = element.getBoundingClientRect(), style = getComputedStyle(element)
      if (element.clientWidth > 0 && element.scrollWidth > element.clientWidth) failures.push('scroll: ' + (element.id || element.className))
      if (rect.left < bounds.left || rect.right > bounds.right) failures.push('bounds: ' + (element.id || element.className))
      for (const child of element.childNodes) {
        if (child.nodeType !== Node.TEXT_NODE || !child.textContent?.trim()) continue
        const range = document.createRange(); range.selectNodeContents(child)
        for (const text of range.getClientRects()) {
          if (text.left < rect.left || text.right > rect.right || text.left < bounds.left || text.right > bounds.right) failures.push('text: ' + child.textContent.trim())
        }
      }
      if (element instanceof HTMLSelectElement) {
        const context = document.createElement('canvas').getContext('2d')!; context.font = style.font
        const available = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 20
        for (const option of element.selectedOptions) if (context.measureText(option.text).width > available) failures.push('select: ' + element.id)
      }
    }
    return failures
  })
  expect(failures, 'zero horizontal text/control overflow, no slack or clipping masks').toEqual([])
}

async function review(page: Page, root: Locator, info: TestInfo, name: string) {
  await noOverflow(root)
  await root.evaluate(element => { element.scrollTop = 0 })
  const height = await root.evaluate(element => ({ client: element.clientHeight, scroll: element.scrollHeight }))
  // Capture every scroll position, not just endpoints that could omit the middle stats.
  for (let offset = 0; offset < height.scroll; offset += height.client || height.scroll) {
    await root.evaluate((element, offset) => { element.scrollTop = offset }, offset)
    const path = info.outputPath('settings-workbench-inspector-' + name + '-' + offset + '.png')
    await page.screenshot({ path }); await info.attach(name + '-' + offset, { path, contentType: 'image/png' })
  }
  await root.evaluate(element => { element.scrollTop = 0 })
}

async function shipNames(page: Page, locale: Language, name: string, english: string) {
  // Inspect the caption text node separately: the hint must not hide an empty name.
  await expect.poll(() => page.locator('.ship-caption').evaluate(element => element.firstChild?.textContent ?? '')).toBe(name)
  await expect(page.locator('#ship')).toHaveAccessibleName(t(locale, 'catalog.shipAction', { name }))
  await expect(page.locator('.ship-label')).toHaveText(english)
  if (await page.locator('#ship img').count()) await expect(page.locator('#ship img')).toHaveAttribute('alt', name)
  if (await page.locator('.ship-menu').count()) await expect(page.locator('.ship-menu .menu-title')).toHaveText(name)
}

async function realDevInspectorNames(page: Page, locale: Language) {
  const before = await state(page)
  await page.evaluate(async () => {
    const languagePath = '/src/lib/settings/language.svelte.ts', storePath = '/src/lib/workbench/store.svelte.ts'
    const providerPath = '/src/lib/providers/client.ts'
    const { language } = await import(/* @vite-ignore */ languagePath)
    const { workbench } = await import(/* @vite-ignore */ storePath)
    const { providerClient } = await import(/* @vite-ignore */ providerPath)
    const item = language.item.bind(language), restores: Array<() => void> = []
    const probe = window.inspectorNameProbe = { seen: [], calls: {}, marker: false, restore: () => {} } as Window['inspectorNameProbe']
    language.item = (value: { name: string; englishName: string; names?: HostNames }) => {
      // Library stays mounted while hidden and uses the same Rifter map. Attribute
      // observations to the actual DEV component caller, not another consumer.
      const inspector = new Error().stack?.includes('/ui/workbench/FittingInspector.svelte')
      if (inspector) probe.seen.push({ englishName: value.englishName, mapped: Object.hasOwn(value, 'names'), names: value.names })
      const result = item(value) // Always retain the real reactive locale read.
      // Test-only causal control: display surfaces follow item(), not the independent English label.
      return inspector && probe.marker && value.names ? 'Inspector consumer {name} <b>$&' : result
    }
    const observe = (target: Record<string, (...args: unknown[]) => unknown>, method: string) => {
      const original = target[method]
      if (typeof original !== 'function') return
      target[method] = (...args: unknown[]) => {
        probe.calls[method] = (probe.calls[method] ?? 0) + 1
        return original.apply(target, args)
      }
      restores.push(() => { target[method] = original })
    }
    for (const method of ['search', 'type', 'layout', 'rack', 'charges', 'requirements', 'states', 'acceptedStates', 'inventory']) observe(workbench.catalogClient, method)
    observe(workbench.engineClient, 'evaluateFit'); observe(providerClient, 'quote')
    probe.restore = () => { language.item = item; restores.forEach(restore => restore()) }
  })
  const alternate: Language = locale === 'en' ? 'ru' : 'en'
  await page.locator('#ship').focus(); await page.keyboard.press('Shift+F10')
  await page.evaluate(() => { window.inspectorNameProbe.marker = true })
  await setLocale(page, alternate)
  // Honest original-source red: equivalent visible strings cannot demonstrate the dependency swap.
  // This observes the actual component payload; no names are injected into it.
  const seen = await page.evaluate(() => window.inspectorNameProbe.seen)
  expect(seen.filter(value => value.englishName === 'Rifter'), 'Inspector passes the real exact-ID Rifter map to item()')
    .toContainEqual({ englishName: 'Rifter', mapped: true, names: devNames[587] })
  await shipNames(page, alternate, 'Inspector consumer {name} <b>$&', 'Rifter')
  await expect(page.locator('.ship-caption b, .ship-menu .menu-title b')).toHaveCount(0)
  await page.evaluate(() => { window.inspectorNameProbe.marker = false })
  await setLocale(page, locale)
  await shipNames(page, locale, officialName(devNames[587], locale)!, 'Rifter')
  await page.keyboard.press('Escape'); await expect(page.locator('#ship')).toBeFocused()

  const longest = longestByLocale.get(locale)!
  for (const id of new Set([587, 582, 670, 22448, 91174, longest, 999999])) {
    // The fixture is already Rifter; retain its observations without a no-op write.
    if (id !== 587) await page.evaluate(async id => {
      const path = '/src/lib/workbench/store.svelte.ts'
      const { workbench } = await import(/* @vite-ignore */ path)
      workbench.fitting.input.hullTypeId = id
    }, id)
    await expect(page.locator('#engine-status')).toHaveText(catalogs[locale]['inspector.unavailable'])
    const row = canonical.find(row => row.id === id)
    const legacyByLocale = new Map<Language, string>()
    const expected = async (value: Language) => {
      if (!row) return catalogs[value]['inspector.ship']
      if (devNames[id]) return officialName(devNames[id], value)!
      const cached = legacyByLocale.get(value)
      if (cached !== undefined) return cached
      const name = await page.evaluate(async ({ row, value }) => {
        const path = '/src/lib/i18n/translator.ts'
        const { gameName } = await import(/* @vite-ignore */ path)
        return gameName(row.name, row.en, value)
      }, { row, value })
      legacyByLocale.set(value, name)
      return name
    }
    await page.locator('#ship').focus(); await page.keyboard.press('Shift+F10')
    await shipNames(page, locale, await expected(locale), row?.en ?? catalogs[locale]['inspector.shipLabel'])
    await noOverflow(page.locator('.inspector')); await noOverflow(page.locator('.ship-menu'))
    const retained = await state(page, 'dev')
    await setLocale(page, alternate)
    await shipNames(page, alternate, await expected(alternate), row?.en ?? catalogs[alternate]['inspector.shipLabel'])
    const alternateState = await state(page, 'dev')
    expect(alternateState.state).toBe(retained.state)
    expect(alternateState.calls).toEqual(retained.calls)
    await setLocale(page, locale)
    await shipNames(page, locale, await expected(locale), row?.en ?? catalogs[locale]['inspector.shipLabel'])
    const restoredState = await state(page, 'dev')
    expect(restoredState.state).toBe(retained.state)
    expect(restoredState.calls).toEqual(retained.calls)
    await page.keyboard.press('Escape'); await expect(page.locator('#ship')).toBeFocused()
  }
  const payloads = await page.evaluate(() => window.inspectorNameProbe.seen)
  for (const id of new Set([587, 582, longest])) {
    expect(payloads).toContainEqual({ englishName: canonical.find(row => row.id === id)!.en, mapped: true, names: devNames[id] })
  }
  for (const id of [670, 22448, 91174]) {
    const english = canonical.find(row => row.id === id)!.en
    expect(payloads.some(value => value.englishName === english && !value.mapped)).toBe(true)
    expect(payloads.some(value => value.englishName === english && value.mapped)).toBe(false)
  }
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    workbench.fitting.input.hullTypeId = 587
    window.inspectorNameProbe.restore()
  })
  await shipNames(page, locale, officialName(devNames[587], locale)!, 'Rifter')
  await expect(page.locator('#engine-status')).toHaveText(catalogs[locale]['inspector.unavailable'])
  expect(await state(page)).toBe(before)
}

type Mode = 'full' | 'over' | 'partial' | 'received' | 'zero-speed' | 'unsupported-speed' | 'safe-error' | 'unknown-error' | 'pending'
async function engine(page: Page, mode: Mode) {
  await page.evaluate(async mode => {
    const storePath = '/src/lib/workbench/store.svelte.ts', contractPath = '/src/lib/engine/host-contract.ts'
    const { workbench } = await import(/* @vite-ignore */ storePath)
    const { HostClientError } = await import(/* @vite-ignore */ contractPath)
    const harness = window as unknown as { inspectorCalls: number; releaseInspector: () => void }
    // Synthetic presentation responses only, never real Host acceptance or game formulas.
    const partial = { items: { hull: { 48: 0 } }, stats: { 'cpu.used': 0, 'dps.total': 0, 'cap.stability': 123 },
      unsupported: ['cap.stability'], issues: [{ severity: 'warning' as const, code: 'OPAQUE', path: null, message: '設定 {name} <b>$&' }] }
    workbench.engineClient = { async evaluateFit() {
      harness.inspectorCalls = (harness.inspectorCalls ?? 0) + 1
      if (mode === 'safe-error') throw new HostClientError('ENGINE_EXIT', 'private path/stderr', { token: 'private' })
      if (mode === 'unknown-error') throw new Error('private provider text {name}')
      if (mode === 'pending') return new Promise(resolve => { harness.releaseInspector = () => resolve(partial) })
      if (mode === 'full' || mode === 'over') return {
        schemaVersion: 'fit-eval-v1', engineVersion: 'presentation-' + mode, dataBuild: 0, items: {},
        stats: { 'cpu.used': mode === 'full' ? 130 : 131, 'cpu.total': 130, 'pg.used': 42, 'pg.total': 41,
          'calibration.used': 1, 'calibration.total': 0 }, unsupported: ['cap.stability'],
        issues: [{ severity: 'error', path: null, code: 'SYNTHETIC', message: 'presentation diagnostic' }],
      }
      if (mode === 'received' || mode === 'zero-speed' || mode === 'unsupported-speed') return { items: { hull: { 48: 130 } }, stats: { 'cpu.used': 12.5, 'cpu.total': 130,
        'pg.used': 0, 'pg.total': 41, 'calibration.used': 0, 'calibration.total': 400, 'hp.shield': 350,
        'hp.armor': 450, 'hp.hull': 350, 'cap.capacity': 250, signature: 35, 'lock.range': 22500,
        'lock.scanres': 660, 'drone.bay_m3': 0, 'drone.bandwidth_total_mbit_s': 0,
        'resist.shield.em': 0, 'resist.shield.thermal': 0.2, 'resist.shield.kinetic': 0.4, 'resist.shield.explosive': 0.5,
        'speed.max': mode === 'zero-speed' ? 0 : 512.5, 'dps.total': 0 }, issues: [],
        unsupported: mode === 'unsupported-speed' ? ['speed.max'] : [] }
      return partial
    } }
  }, mode)
}

for (const locale of Object.keys(languages) as Language[]) for (const theme of ['dark', 'light'] as const) {
  test('inspector ' + locale + '/' + theme + ': retained copy, result boundaries and strict overflow', async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Review evidence only, never frozen baselines')
    await page.addInitScript(({ locale, theme }) => {
      localStorage.setItem('fitlab-language', locale); localStorage.setItem('fitlab.theme', theme)
    }, { locale, theme })
    await page.goto('/#fitting')
    await expect(page.locator('#engine-status')).toHaveText(catalogs[locale]['inspector.unavailable'])
    await realDevInspectorNames(page, locale)
    const inspector = page.locator('.inspector'), catalog = catalogs[locale]
    const alternate: Language = locale === 'en' ? 'ru' : 'en'
    await expect(page.locator('#engine-status')).toHaveText(catalog['inspector.unavailable'])
    const fixtureName = await page.evaluate(async () => {
      const path = '/src/lib/settings/language.svelte.ts'
      const { language } = await import(/* @vite-ignore */ path)
      return language.name('裂谷级', 'Rifter')
    })
    await expect(page.locator('.ship-caption')).toContainText(fixtureName)
    await expect(page.locator('#editor-page h1')).toHaveText(fixture.fits[0]!.name)
    await expect(inspector.locator(':scope > .notice')).toHaveText(catalog['inspector.fixtureNotice'])
    await expect(page.locator('#resources')).toHaveAccessibleName(catalog['inspector.resourcesUnavailable'])
    await expect(page.locator('#active-scenario')).toHaveAccessibleName(catalog['inspector.applyScenario'])
    await expect(page.locator('#active-scenario')).toHaveAttribute('title', catalog['inspector.scenarioUnavailable'])
    await expect(page.locator('#active-scenario option')).toHaveText(catalog['inspector.noScenario'])
    await expect(page.locator('.scenario-inline small')).toHaveText(catalog['inspector.localFixture'])
    await review(page, inspector, info, locale + '-' + theme + '-fixture')

    // Wrap the same unavailable client to count any accidental reevaluation on a locale change.
    await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts'
      const { workbench } = await import(/* @vite-ignore */ path), client = workbench.engineClient
      const harness = window as unknown as { inspectorCalls: number }; harness.inspectorCalls = 0
      workbench.engineClient = { evaluateFit: (input: import('../../src/lib/engine/types').FitInput) => {
        harness.inspectorCalls++; return client.evaluateFit(input)
      } }
    })
    await expect(inspector.locator(':scope > .notice')).toHaveText(catalog['inspector.disconnectedNotice'])
    const initial = await state(page)
    await setLocale(page, alternate)
    await expect(page.locator('#engine-status')).toHaveText(catalogs[alternate]['inspector.unavailable'])
    expect(await state(page)).toBe(initial); await setLocale(page, locale)

    for (const [selector, key] of [['#edit-scenario', 'inspector.scenarioDialog'], ['#ship', 'inspector.equipmentDialog'], ['#active-scenario', 'inspector.calculationDialog']] as const) {
      const control = page.locator(selector); await control.focus()
      if (selector === '#active-scenario') await control.dispatchEvent('change')
      else await page.keyboard.press('Enter')
      const dialog = page.locator('.inspector dialog[open]')
      await expect(dialog).toHaveAccessibleName(catalog['inspector.featureUnavailable'])
      await expect(dialog.locator('p')).toHaveText(catalog[key])
      const before = await state(page)
      await setLocale(page, alternate); await expect(dialog.locator('p')).toHaveText(catalogs[alternate][key])
      expect(await state(page)).toBe(before); await setLocale(page, locale)
      await review(page, dialog, info, locale + '-' + theme + '-' + key.split('.').at(-1))
      await page.keyboard.press('Escape'); await expect(control).toBeFocused()
    }
    await page.locator('#ship').focus(); await page.keyboard.press('Shift+F10')
    const menu = page.locator('.ship-menu')
    await expect(menu).toHaveAccessibleName(catalog['inspector.shipActions'])
    await expect(menu.locator('button').first()).toBeDisabled()
    await expect(menu.locator('button').first()).toHaveAttribute('title', catalog['inspector.ammoUnavailable'])
    await expect(menu.locator('button').first()).toHaveText(catalog['inspector.unloadAmmo'])
    const beforeMenu = await state(page)
    await setLocale(page, alternate); await expect(menu.locator('button').last()).toHaveText(catalogs[alternate]['inspector.showInfo'])
    expect(await state(page)).toBe(beforeMenu); await setLocale(page, locale)
    await review(page, menu, info, locale + '-' + theme + '-menu')
    await page.keyboard.press('Escape'); await expect(page.locator('#ship')).toBeFocused()
    await page.keyboard.press('Shift+F10'); await menu.locator('button').last().click()
    await expect(page.locator('#info-window')).toBeVisible()
    await page.keyboard.press('Escape'); await expect(page.locator('#ship')).toBeFocused()

    await engine(page, 'pending')
    await expect(page.locator('#engine-status')).toHaveText(catalog['inspector.calculating'])
    const source = page.locator('footer.status .source'), summary = inspector.locator('.fit-summary')
    await expect(source).toHaveText(catalog['inspector.calculating'])
    await expect(summary).toHaveCount(0)
    const pending = await state(page)
    await setLocale(page, alternate); await expect(page.locator('#engine-status')).toHaveText(catalogs[alternate]['inspector.calculating'])
    expect(await state(page)).toBe(pending); await setLocale(page, locale)
    await review(page, inspector, info, locale + '-' + theme + '-loading')
    await engine(page, 'safe-error')
    await expect(inspector.locator(':scope > .notice')).toHaveText(t(locale, 'inspector.engineDisconnected', { code: 'ENGINE_EXIT' }))
    const failed = await state(page)
    await setLocale(page, alternate)
    await expect(inspector.locator(':scope > .notice')).toHaveText(t(alternate, 'inspector.engineDisconnected', { code: 'ENGINE_EXIT' }))
    expect(await state(page)).toBe(failed); await setLocale(page, locale)
    await page.evaluate(() => (window as unknown as { releaseInspector: () => void }).releaseInspector())
    await expect(page.locator('#engine-status')).toHaveText(catalog['inspector.unavailable'])
    await expect(page.locator('#resources')).toBeEmpty()
    await expect(source).toHaveText(catalog['fitting.sourceUnavailable'])
    await expect(summary).toHaveCount(0)
    await expect(inspector).not.toContainText(/private|stderr|123/)
    await review(page, inspector, info, locale + '-' + theme + '-safe-error')
    await engine(page, 'unknown-error')
    await expect(inspector.locator(':scope > .notice')).toHaveText(catalog['inspector.evaluationFailed'])
    const unknown = await state(page)
    await setLocale(page, alternate); await expect(inspector.locator(':scope > .notice')).toHaveText(catalogs[alternate]['inspector.evaluationFailed'])
    expect(await state(page)).toBe(unknown); await setLocale(page, locale)
    await review(page, inspector, info, locale + '-' + theme + '-unknown-error')

    for (const mode of ['received', 'partial'] as const) {
      await engine(page, mode); await expect(page.locator('#engine-status')).toHaveText(catalog['fit.available'])
      await expect(page.locator('[data-stat="dps.total"]')).toHaveText(t(locale, 'fit.value', { value: new Intl.NumberFormat(locale).format(0), unit: 'HP/s' }))
      await expect(page.locator('[data-stat="cap.stability"]')).toHaveText(catalog['fit.unavailable'])
      await expect(page.locator('[data-stat="speed.max"]')).toHaveText(catalog['fit.unavailable'])
      await expect(source).toHaveText(catalog['inspector.localFixture'])
      await expect(summary.locator('span')).toHaveText([catalog['fit.legalityUnknown'], catalog['fit.completenessUnknown']])
      const cpu = inspector.locator('.resource').filter({ has: page.locator('[data-stat="cpu.used"]') })
      await expect(cpu.locator('meter')).toHaveCount(0)
      await expect(cpu.locator('output')).toHaveAccessibleName(catalog['fit.cpu'] + ' ' + catalog['fit.capacityUnknown'])
      if (mode === 'partial') {
        await expect(cpu.locator('.partial')).toHaveText(t(locale, 'fit.resourceUsed', { value: '0' }))
        await expect(page.locator('[data-stat="cpu.used"]')).toHaveText(catalog['fit.unavailable'])
        await expect(page.locator('[data-stat="hp.shield"]')).toHaveText(catalog['fit.unavailable'])
        await expect(page.locator('#ship-stats .notice')).toHaveText(t(locale, 'fit.issue', {
          severity: catalog['fit.warning'], path: catalog['inspector.ship'], code: 'OPAQUE', message: '設定 {name} <b>$&',
        }))
        await expect(page.locator('#ship-stats .notice b')).toHaveCount(0)
      }
      // A computed value alone cannot supply official unit metadata.
      for (const sample of resourceSamples) {
        await expect(page.locator(`[data-stat="${sample.key}.used"]`)).toHaveText(catalog['fit.unavailable'])
      }
      const before = await state(page)
      await setLocale(page, alternate); await expect(page.locator('#engine-status')).toHaveText(catalogs[alternate]['fit.available'])
      expect(await state(page)).toBe(before); await setLocale(page, locale)
      await review(page, inspector, info, locale + '-' + theme + '-' + mode)
    }

    // Official maps are retained as data; type lookup must not repeat on locale changes.
    await page.evaluate(async item => {
      const path = '/src/lib/workbench/store.svelte.ts'
      const { workbench } = await import(/* @vite-ignore */ path), original = workbench.catalogClient
      const client = Object.create(original)
      const harness = window as unknown as { inspectorCatalogCalls: number }; harness.inspectorCatalogCalls = 0
      client.source = 'engine'
      client.type = async (id: number) => {
        harness.inspectorCatalogCalls++
        return id === item.typeId ? { status: 'available', value: item } : original.type(id)
      }
      workbench.catalogClient = client
    }, hull)
    await expect(page.locator('.ship-caption')).toContainText(officialName(official.items[0]!.type.names, locale)!)
    await engine(page, 'received')
    const speed = page.locator('[data-stat="speed.max"]')
    const speedText = (locale: Language) => t(locale, 'fit.value', { value: new Intl.NumberFormat(locale).format(512.5),
      unit: officialName(speedNames, locale)! })
    expect(512.5).not.toBe(official.items[0]!.attributes['37'])
    await expect(speed).toHaveAttribute('data-value', '512.5')
    await expect(speed).toHaveText(speedText(locale))
    for (const sample of resourceSamples) {
      await expect(page.locator(`[data-stat="${sample.key}.used"]`)).toHaveText(resourceText(locale, sample))
      await expect(page.locator(`[data-stat="${sample.key}.used"]`)).toHaveAttribute('data-value', String(sample.used))
    }
    const officialState = await state(page)
    await setLocale(page, alternate)
    await expect(page.locator('.ship-caption')).toContainText(officialName(official.items[0]!.type.names, alternate)!)
    await expect(speed).toHaveText(speedText(alternate))
    for (const sample of resourceSamples) await expect(page.locator(`[data-stat="${sample.key}.used"]`)).toHaveText(resourceText(alternate, sample))
    expect(await state(page)).toBe(officialState); await setLocale(page, locale)
    await expect(speed).toHaveText(speedText(locale))
    for (const sample of resourceSamples) await expect(page.locator(`[data-stat="${sample.key}.used"]`)).toHaveText(resourceText(locale, sample))
    await review(page, inspector, info, locale + '-' + theme + '-official')
    const cpu = inspector.locator('.resource').filter({ has: page.locator('#resource-cpu') })
    const meter = cpu.getByRole('meter')
    await expect(meter).toHaveAccessibleName(catalog['fit.cpu'] + ' ' + catalog['fit.capacityBelow'])
    const normal = page.viewportSize()!
    for (const mode of ['full', 'over'] as const) {
      await engine(page, mode)
      const capacity = mode === 'full' ? catalog['fit.capacityFull'] : catalog['fit.capacityOver']
      const pair = t(locale, 'fit.meter', { used: mode === 'full' ? '130' : '131', total: '130',
        unit: officialName(hull.attributeInfo![48]!.unit!.displayName, locale)! })
      await expect(meter).toHaveAccessibleName(catalog['fit.cpu'] + ' ' + capacity)
      await expect(meter).toHaveAttribute('aria-valuetext', pair)
      await expect(cpu.locator('output')).toHaveText(pair)
      await expect(cpu).toHaveAttribute('data-capacity', mode)
      await expect(meter).toHaveCSS('height', '4px')
      const colors = await cpu.evaluate(row => {
        const style = getComputedStyle(row)
        return { text: style.color, fill: style.getPropertyValue('--fill'), danger: style.getPropertyValue('--danger'),
          accent: style.getPropertyValue('--accent'), meter: getComputedStyle(row.querySelector('meter')!).accentColor }
      })
      expect(colors.fill.trim()).toBe((mode === 'over' ? colors.danger : colors.accent).trim())
      if (mode === 'over') {
        await expect(cpu).toHaveClass(/\bover\b/)
        expect(colors.meter).toBe(colors.text)
      } else await expect(cpu).not.toHaveClass(/\bover\b/)
      await expect(inspector.locator('.resource.over #resource-pg')).toContainText(catalog['fit.capacityOver'])
      await expect(inspector.locator('[data-stat="calibration.used"]')).toHaveText(t(locale, 'fit.meter', { used: '1', total: '0', unit: '' }))
      await expect(inspector.locator('#resources meter')).toHaveCount(2)
      await expect(inspector.locator('#ship-stats .notice')).toContainText('presentation diagnostic')
      await expect(summary.locator('span')).toHaveText([catalog['fit.legalityUnknown'], catalog['fit.completenessUnknown']])
      await expect(source.locator('span')).toHaveText([catalog['inspector.localFixture'],
        t(locale, 'fit.engineVersion', { version: 'presentation-' + mode }), t(locale, 'fit.dataBuild', { build: '0' })])
      const before = await state(page)
      await page.locator('#ship').focus()
      for (const width of [normal.width, 800]) {
        await page.setViewportSize({ ...normal, width })
        await expect(source).toBeVisible()
        await noOverflow(page.locator('footer.status'))
        await noOverflow(inspector)
        await info.attach('resources-' + mode + '-' + width, {
          body: await inspector.locator('#resources').screenshot(), contentType: 'image/png',
        })
      }
      await setLocale(page, alternate)
      await expect(summary.locator('span')).toHaveText([catalogs[alternate]['fit.legalityUnknown'], catalogs[alternate]['fit.completenessUnknown']])
      await expect(source).toContainText(t(alternate, 'fit.dataBuild', { build: '0' }))
      await expect(page.locator('#ship')).toBeFocused()
      await setLocale(page, locale)
      await page.setViewportSize(normal)
      expect(await state(page)).toBe(before)
    }
    await engine(page, 'pending')
    await expect(source).toHaveText(catalog['inspector.calculating'])
    await expect(inspector.locator('#resources')).toBeEmpty()
    await expect(summary).toHaveCount(0)
    await engine(page, 'received')
    await page.evaluate(() => (window as unknown as { releaseInspector: () => void }).releaseInspector())
    await expect(meter).toHaveAccessibleName(catalog['fit.cpu'] + ' ' + catalog['fit.capacityBelow'])
    await expect(source).toHaveText(catalog['inspector.localFixture'])
    // A missing selected entry must fall back only to the declared English name.
    await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts'
      const { workbench } = await import(/* @vite-ignore */ path), original = workbench.catalogClient
      const client = Object.create(original)
      client.type = async (id: number) => {
        const result = await original.type(id)
        if (result.status !== 'available') return result
        const attributes = (result.value as CatalogItem).attributeInfo!
        return { ...result, value: { ...result.value, names: { en: result.value.englishName },
          attributeInfo: Object.fromEntries(Object.entries(attributes).map(([id, attribute]) =>
            [id, [11, 37, 48].includes(Number(id)) ? { ...attribute,
              unit: { displayName: { en: attribute.unit!.displayName.en! } } } : attribute])) } }
      }
      workbench.catalogClient = client
    })
    await expect(page.locator('.ship-caption')).toContainText('Rifter')
    const englishSpeed = (locale: Language) => t(locale, 'fit.value', { value: new Intl.NumberFormat(locale).format(512.5),
      unit: speedNames.en! })
    await expect(speed).toHaveText(englishSpeed(locale))
    for (const sample of resourceSamples) await expect(page.locator(`[data-stat="${sample.key}.used"]`)).toHaveText(resourceText(locale, sample, true))
    const fallback = await state(page)
    await setLocale(page, alternate); await expect(page.locator('.ship-caption')).toContainText('Rifter')
    await expect(speed).toHaveText(englishSpeed(alternate))
    for (const sample of resourceSamples) await expect(page.locator(`[data-stat="${sample.key}.used"]`)).toHaveText(resourceText(alternate, sample, true))
    expect(await state(page)).toBe(fallback); await setLocale(page, locale)
    await expect(speed).toHaveText(englishSpeed(locale))
    for (const sample of resourceSamples) await expect(page.locator(`[data-stat="${sample.key}.used"]`)).toHaveText(resourceText(locale, sample, true))
    await page.locator('#ship img').dispatchEvent('error')
    await expect(page.locator('.image-unavailable')).toHaveText(catalog['inspector.imageUnavailable'])
    await review(page, inspector, info, locale + '-' + theme + '-image-fallback')
  })
}

async function speedMetadata(page: Page, item: CatalogItem) {
  await page.evaluate(async item => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const client = Object.create(workbench.catalogClient)
    client.source = 'engine'
    client.type = async () => ({ status: 'available', value: item })
    workbench.catalogClient = client
  }, item)
  const identity = await page.evaluate(async item => {
    const storePath = '/src/lib/workbench/store.svelte.ts', languagePath = '/src/lib/settings/language.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ storePath)
    const { language, t } = await import(/* @vite-ignore */ languagePath)
    return { locale: language.current, name: item.typeId === workbench.input.hullTypeId ? language.item(item)
      : t('catalog.itemUnavailable', { typeId: workbench.input.hullTypeId }),
    english: item.typeId === workbench.input.hullTypeId ? item.englishName : '' }
  }, item)
  await shipNames(page, identity.locale, identity.name, identity.english)
}

test('CPU and powergrid: official Russian units label computed used and total', async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'Synthetic presentation controls only')
  await page.addInitScript(() => localStorage.setItem('fitlab-language', 'ru'))
  await page.goto('/#fitting')
  await engine(page, 'received')
  await speedMetadata(page, { ...hull, attributes: { 48: 999999, 11: 999999 } })
  for (const [key, attributeId, used, total] of [['cpu', 48, '12,5', '130'], ['pg', 11, '0', '41']] as const) {
    await expect.soft(page.locator(`[data-stat="${key}.used"]`)).toHaveText(t('ru', 'fit.meter', {
      used, total, unit: officialName(hull.attributeInfo![attributeId]!.unit!.displayName, 'ru')!,
    }))
  }
})

test('CPU and powergrid: missing units, strict identities, empty labels and computed boundaries', async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'Synthetic presentation controls only')
  await page.addInitScript(() => localStorage.setItem('fitlab-language', 'ru'))
  await page.goto('/#fitting')
  await engine(page, 'received')
  const unavailable = catalogs.ru['fit.unavailable']
  for (const sample of resourceSamples) {
    const output = page.locator(`[data-stat="${sample.key}.used"]`), metadata = hull.attributeInfo![sample.id]!
    await speedMetadata(page, hull); await expect(output).toHaveText(resourceText('ru', sample))
    for (const invalid of [{ ...hull, typeId: 588 }, { ...hull, attributeInfo: undefined }, { ...hull, attributeInfo: {} },
      { ...hull, attributeInfo: { [sample.id + 1]: metadata } },
      ...[{ ...metadata, name: 'not' + metadata.name }, { ...metadata, unitId: metadata.unitId! + 1 },
        { ...metadata, unitId: null, unit: null }, { ...metadata, unit: null },
        { ...metadata, unit: { displayName: {} } }, { ...metadata, unit: { displayName: { ja: 'official-only-without-English' } } }]
        .map(attribute => ({ ...hull, attributeInfo: { ...hull.attributeInfo, [sample.id]: attribute } }))]) {
      await speedMetadata(page, invalid); await expect(output).toHaveText(unavailable)
      await expect(output).toHaveAttribute('data-value', String(sample.used))
      // Restore a valid value between controls, so unavailable cannot mask the next case.
      await speedMetadata(page, hull); await expect(output).toHaveText(resourceText('ru', sample))
    }
    await speedMetadata(page, { ...hull, attributeInfo: { ...hull.attributeInfo,
      [sample.id]: { ...metadata, unit: { displayName: { en: '' } } } } })
    await expect(output).toHaveText(t('ru', 'fit.meter', {
      used: new Intl.NumberFormat('ru').format(sample.used), total: new Intl.NumberFormat('ru').format(sample.total), unit: '',
    }))
    await speedMetadata(page, hull)
    const used = sample.key + '.used', total = sample.key + '.total'
    for (const control of [
      { stats: { [used]: 0, [total]: 0 }, unsupported: [], zero: true },
      { stats: { [used]: 0 }, unsupported: [] }, { stats: { [total]: 10 }, unsupported: [] },
      ...[sample.key, used, total].map(key => ({ stats: { [used]: 0, [total]: 10 }, unsupported: [key] })),
      ...[NaN, Infinity, -Infinity].flatMap(value => [
        { stats: { [used]: value, [total]: 10 }, unsupported: [] },
        { stats: { [used]: 0, [total]: value }, unsupported: [] },
      ]),
    ]) {
      await page.evaluate(async ({ stats, unsupported }) => {
        const path = '/src/lib/workbench/store.svelte.ts'
        const { workbench } = await import(/* @vite-ignore */ path)
        workbench.engineClient = { async evaluateFit() { return { items: {}, stats, unsupported, issues: [] } } }
      }, control)
      await expect(output).toHaveText('zero' in control ? t('ru', 'fit.meter', { used: '0', total: '0',
        unit: officialName(metadata.unit!.displayName, 'ru')! }) : unavailable)
      // Recover between cases, including used/total nonfinite and unsupported controls.
      await engine(page, 'received'); await expect(output).toHaveText(resourceText('ru', sample))
    }
  }
  // Calibration is dimensionless and unchanged by absent resource metadata.
  await speedMetadata(page, { ...hull, attributeInfo: undefined })
  await expect(page.locator('[data-stat="calibration.used"]')).toHaveText(t('ru', 'fit.meter', { used: '0', total: '400', unit: '' }))
})

test('maximum speed: computed zero, unavailable metadata, strict identity and empty official unit', async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'Synthetic presentation controls only')
  await page.addInitScript(() => localStorage.setItem('fitlab-language', 'ru'))
  await page.goto('/#fitting')
  await engine(page, 'received')
  const speed = page.locator('[data-stat="speed.max"]'), unavailable = catalogs.ru['fit.unavailable']
  await expect(speed).toHaveText(unavailable)
  await speedMetadata(page, hull)
  const expected = (value: string) => t('ru', 'fit.value', { value, unit: officialName(speedNames, 'ru')! })
  await expect(speed).toHaveText(expected('512,5'))
  await expect(speed).toHaveAttribute('data-value', '512.5')
  const metadata = hull.attributeInfo![37]!
  await engine(page, 'zero-speed')
  await expect(speed).toHaveText(expected('0'))
  await expect(speed).toHaveAttribute('data-value', '0')
  await engine(page, 'unsupported-speed'); await expect(speed).toHaveText(unavailable)
  await engine(page, 'partial'); await expect(speed).toHaveText(unavailable)
  await engine(page, 'received')
  await expect(speed).toHaveText(expected('512,5'))
  for (const invalid of [{ ...hull, attributeInfo: undefined }, { ...hull, attributeInfo: {} },
    ...[{ ...metadata, name: 'notMaxVelocity' }, { ...metadata, unitId: 12 }, { ...metadata, unit: null },
      { ...metadata, unit: { displayName: {} } }, { ...metadata, unit: { displayName: { ja: 'm/sec' } } }]
      .map(attribute => ({ ...hull, attributeInfo: { 37: attribute } }))]) {
    await speedMetadata(page, invalid); await expect(speed).toHaveText(unavailable)
    await expect(speed).toHaveAttribute('data-value', '512.5')
    // Restore the valid unit between controls so a previous unavailable state cannot mask a regression.
    await speedMetadata(page, hull)
    await expect(speed).toHaveText(expected('512,5'))
  }
  await speedMetadata(page, { ...hull, attributeInfo: { 37: { ...metadata, unit: { displayName: { en: '' } } } } })
  await expect(speed).toHaveText(t('ru', 'fit.value', { value: '512,5', unit: '' }))
  await expect(speed).toHaveAttribute('data-value', '512.5')
})

test('official units: late hull and client metadata never label a different draft', async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'Synthetic deferred metadata only')
  await page.addInitScript(() => localStorage.setItem('fitlab-language', 'ru'))
  await page.goto('/#fitting')
  await engine(page, 'received')
  const speed = page.locator('[data-stat="speed.max"]'), unavailable = catalogs.ru['fit.unavailable']
  let draftId = 587
  const expectResources = async (available: boolean, name = available ? officialName(hull.names, 'ru', hull.englishName)!
    : t('ru', 'catalog.itemUnavailable', { typeId: draftId }), english = available ? hull.englishName : '') => {
    for (const sample of resourceSamples) {
      const row = page.locator('.resource').filter({ has: page.locator('#resource-' + sample.key) })
      await expect(row.locator('output')).toHaveText(available ? resourceText('ru', sample) : unavailable)
      await expect(row).toHaveAttribute('data-capacity', available ? 'below' : 'unknown')
      await expect(row.locator('meter')).toHaveCount(available ? 1 : 0)
    }
    await shipNames(page, 'ru', name, english)
  }
  await speedMetadata(page, hull)
  const expected = t('ru', 'fit.value', { value: '512,5', unit: officialName(speedNames, 'ru')! })
  await expect(speed).toHaveText(expected)
  await expectResources(true)
  await page.locator('#ship').focus(); await page.keyboard.press('Shift+F10')
  // Explicit release/settlement controls, no sleeps or retries. Keep each request independently addressable.
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const harness = window as unknown as { speedRequests: { id: number; release: (item: unknown) => Promise<void> }[] }
    harness.speedRequests = []
    const client = Object.create(workbench.catalogClient)
    client.type = (id: number) => new Promise(resolve => {
      harness.speedRequests.push({ id, release: async item => {
        resolve({ status: 'available', value: item })
        const path = '/node_modules/svelte/src/index-client.js'
        const { tick } = await import(/* @vite-ignore */ path); await tick()
      } })
    })
    workbench.catalogClient = client
  })
  await expect(speed).toHaveText(unavailable)
  await expectResources(false)
  await expect.poll(() => page.evaluate(() => (window as unknown as { speedRequests: { id: number }[] }).speedRequests.map(request => request.id))).toEqual([587])
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    workbench.fitting.input.hullTypeId = 588
  })
  draftId = 588
  await expect.poll(() => page.evaluate(() => (window as unknown as { speedRequests: { id: number }[] }).speedRequests.map(request => request.id))).toEqual([587, 588])
  await expect(speed).toHaveAttribute('data-value', '512.5')
  await expectResources(false)
  // The old hull reply arrives after switching drafts; the new hull is still pending.
  await page.evaluate(async item => {
    await (window as unknown as { speedRequests: { release: (item: unknown) => Promise<void> }[] }).speedRequests[0]!.release(item)
  }, hull)
  await expect(speed).toHaveText(unavailable)
  await expectResources(false)
  // A response to the current request with the wrong returned type identity is also invalid.
  await page.evaluate(async item => {
    await (window as unknown as { speedRequests: { release: (item: unknown) => Promise<void> }[] }).speedRequests[1]!.release(item)
  }, hull)
  await expect(speed).toHaveText(unavailable)
  await expectResources(false)
  const currentHull = { ...hull, typeId: 588 }
  await speedMetadata(page, currentHull); await expect(speed).toHaveText(expected)
  await expectResources(true)
  // Same hull, old client: replacing the catalog must invalidate its already-published and pending units.
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const client = Object.create(workbench.catalogClient)
    client.type = () => new Promise(resolve => {
      (window as unknown as { releaseOldClient: (item: unknown) => void }).releaseOldClient = item => resolve({ status: 'available', value: item })
    })
    workbench.catalogClient = client
  })
  await expect(speed).toHaveText(unavailable)
  await expectResources(false)
  const replacementHull = { ...currentHull, attributeInfo: undefined, englishName: 'Current client English', names: { ru: 'Текущий клиент' } }
  await speedMetadata(page, replacementHull); await expect(speed).toHaveText(unavailable)
  await expectResources(false, 'Текущий клиент', 'Current client English')
  await page.evaluate(async item => {
    (window as unknown as { releaseOldClient: (item: unknown) => void }).releaseOldClient(item)
    const path = '/node_modules/svelte/src/index-client.js'
    const { tick } = await import(/* @vite-ignore */ path); await tick()
  }, currentHull)
  await expect(speed).toHaveText(unavailable)
  await expectResources(false, 'Текущий клиент', 'Current client English')
  await speedMetadata(page, currentHull); await expect(speed).toHaveText(expected)
  await expectResources(true)
  await page.keyboard.press('Escape'); await expect(page.locator('#ship')).toBeFocused()
})

test('Inspector Host maps and availability never borrow DEV names; locale switches retain current metadata', async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'Synthetic presentation/ownership controls only')
  await page.goto('/#fitting')
  await expect(page.locator('#engine-status')).toHaveText(catalogs['zh-CN']['inspector.unavailable'])
  await setLocale(page, 'ja')
  const original = await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const harness = window as unknown as { restoreInspectorCatalog: () => void; nameRequests: number }
    const catalog = workbench.catalogClient
    harness.restoreInspectorCatalog = () => { workbench.catalogClient = catalog }
    harness.nameRequests = 0
    return workbench.input.hullTypeId
  })
  for (const id of [587, 670, 22448, 91174]) {
    for (const mode of ['absent', 'empty', 'partial', 'explicit-empty', 'pending', 'unavailable', 'rejected'] as const) {
      await page.evaluate(async ({ id, mode }) => {
        const path = '/src/lib/workbench/store.svelte.ts'
        const { workbench } = await import(/* @vite-ignore */ path)
        const harness = window as unknown as { nameRequests: number }
        workbench.fitting.input.hullTypeId = id
        const client = Object.create(workbench.catalogClient)
        client.source = 'engine'
        client.type = async () => {
          harness.nameRequests++
          if (mode === 'pending') return new Promise(() => {})
          if (mode === 'unavailable') return { status: 'unavailable', reason: 'Synthetic unavailable' }
          if (mode === 'rejected') throw new Error('Synthetic private rejection')
          return { status: 'available', value: { typeId: id, name: `Host identity ${id}`, englishName: `Host English ${id}`,
            groupId: 25, path: [], ...(mode === 'absent' ? {} : { names: mode === 'empty' ? {}
              : mode === 'explicit-empty' ? { en: `Host map ${id}`, ja: '', ru: '' } : { en: `Host map ${id}` } }) } }
        }
        workbench.catalogClient = client
      }, { id, mode })
      const available = !['pending', 'unavailable', 'rejected'].includes(mode)
      const expected = (locale: Language) => available ? mode === 'explicit-empty' ? '' : mode === 'partial'
        ? `Host map ${id}` : `Host English ${id}` : t(locale, 'catalog.itemUnavailable', { typeId: id })
      await shipNames(page, 'ja', expected('ja'), available ? `Host English ${id}` : '')
      await page.locator('#ship').focus(); await page.keyboard.press('Shift+F10')
      await shipNames(page, 'ja', expected('ja'), available ? `Host English ${id}` : '')
      const before = await state(page, 'host')
      await setLocale(page, 'ru'); await shipNames(page, 'ru', expected('ru'), available ? `Host English ${id}` : '')
      const after = await state(page, 'host')
      expect(after.state).toBe(before.state)
      expect(after.calls).toBe(before.calls)
      await setLocale(page, 'ja'); await page.keyboard.press('Escape')
    }
  }
  expect(await page.evaluate(() => (window as unknown as { nameRequests: number }).nameRequests)).toBe(28)
  await page.evaluate(async original => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    workbench.fitting.input.hullTypeId = original
    ;(window as unknown as { restoreInspectorCatalog: () => void }).restoreInspectorCatalog()
  }, original)
  await shipNames(page, 'ja', officialName(devNames[587], 'ja')!, 'Rifter')
})
