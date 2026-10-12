import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { catalogs, t } from '../../src/lib/i18n/keyed/messages'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { officialName } from '../../src/lib/catalog/localization'
import fixture from '../../reference/fixture.json' with { type: 'json' }
import official from '../../src/lib/catalog/official-test-fixture.json' with { type: 'json' }

async function setLocale(page: Page, locale: Language) {
  await page.evaluate(async locale => {
    const path = '/src/lib/settings/language.svelte.ts'
    const { language } = await import(/* @vite-ignore */ path)
    language.set(locale)
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  }, locale)
  await expect(page.locator('html')).toHaveAttribute('lang', locale)
}

async function state(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const storage = { ...localStorage }; delete storage['fitlab-language']
    return JSON.stringify({ snapshot: workbench.snapshot(), input: workbench.input,
      past: workbench.past, future: workbench.future, message: workbench.message, save: workbench.saveLabel,
      evaluation: workbench.evaluation, storage, calls: (window as unknown as { inspectorCalls: number }).inspectorCalls,
      catalogCalls: (window as unknown as { inspectorCatalogCalls: number }).inspectorCatalogCalls })
  })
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

type Mode = 'partial' | 'received' | 'safe-error' | 'unknown-error' | 'pending'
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
      if (mode === 'received') return { items: { hull: { 48: 130 } }, stats: { 'cpu.used': 12.5, 'cpu.total': 130,
        'pg.used': 0, 'pg.total': 41, 'calibration.used': 0, 'calibration.total': 400, 'hp.shield': 350,
        'resist.shield.em': 0, 'resist.shield.thermal': 0.2, 'resist.shield.kinetic': 0.4, 'resist.shield.explosive': 0.5,
        'speed.max': 365, 'dps.total': 0 }, issues: [] }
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
      if (mode === 'partial') {
        await expect(page.locator('[data-stat="cpu.used"]')).toHaveText(catalog['fit.unavailable'])
        await expect(page.locator('[data-stat="hp.shield"]')).toHaveText(catalog['fit.unavailable'])
        await expect(page.locator('#ship-stats .notice')).toContainText('設定 {name} <b>$&')
        await expect(page.locator('#ship-stats .notice b')).toHaveCount(0)
      } else await expect(page.locator('[data-stat="cpu.used"]')).toHaveText(t(locale, 'fit.meter', { used: new Intl.NumberFormat(locale).format(12.5), total: new Intl.NumberFormat(locale).format(130), unit: 'tf' }))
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
    }, { typeId: 587, name: official.items[0]!.type.name, englishName: official.items[0]!.type.name,
      groupId: official.items[0]!.type.groupId, path: [], names: official.items[0]!.type.names })
    await expect(page.locator('.ship-caption')).toContainText(officialName(official.items[0]!.type.names, locale)!)
    const officialState = await state(page)
    await setLocale(page, alternate)
    await expect(page.locator('.ship-caption')).toContainText(officialName(official.items[0]!.type.names, alternate)!)
    expect(await state(page)).toBe(officialState); await setLocale(page, locale)
    await review(page, inspector, info, locale + '-' + theme + '-official')
    // A missing selected entry must fall back only to the declared English name.
    await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts'
      const { workbench } = await import(/* @vite-ignore */ path), original = workbench.catalogClient
      const client = Object.create(original)
      client.type = async (id: number) => {
        const result = await original.type(id)
        return result.status === 'available' ? { ...result, value: { ...result.value, names: { en: result.value.englishName } } } : result
      }
      workbench.catalogClient = client
    })
    await expect(page.locator('.ship-caption')).toContainText('Rifter')
    const fallback = await state(page)
    await setLocale(page, alternate); await expect(page.locator('.ship-caption')).toContainText('Rifter')
    expect(await state(page)).toBe(fallback); await setLocale(page, locale)
    await page.locator('#ship img').dispatchEvent('error')
    await expect(page.locator('.image-unavailable')).toHaveText(catalog['inspector.imageUnavailable'])
    await review(page, inspector, info, locale + '-' + theme + '-image-fallback')
  })
}
