import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { catalogs, t } from '../../src/lib/i18n/keyed/messages'
import { languages, type Language } from '../../src/lib/i18n/languages'
import official from '../../src/lib/catalog/official-test-fixture.json' with { type: 'json' }
import { officialName } from '../../src/lib/catalog/localization'

const catalogTree = '#editor-page .catalog-browser #tree'

async function locale(page: Page, value: Language) {
  await page.evaluate(async value => {
    const path = '/src/lib/settings/language.svelte.ts'
    const { language } = await import(/* @vite-ignore */ path)
    language.set(value)
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  }, value)
  await expect(page.locator('html')).toHaveAttribute('lang', value)
}
async function retained(page: Page, beforeRead?: () => void) {
  // Catalog replacement schedules a debounced search independently of fitting edits.
  // Finish that relevant search before including its call count in the baseline.
  await expect(page.locator(catalogTree)).toHaveAttribute('aria-busy', 'false')
  beforeRead?.()
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const storage = { ...localStorage }; delete storage['fitlab-language']
    return JSON.stringify({ snapshot: workbench.snapshot(), input: workbench.input, past: workbench.past,
      future: workbench.future, message: workbench.message, selected: workbench.selectedTarget,
      request: workbench.equipmentRequest, filter: workbench.catalogFilter, evaluation: workbench.evaluation,
      storage, calls: (window as unknown as { fittingCalls: Record<string, number> }).fittingCalls })
  })
}
async function overflow(root: Locator) {
  expect(await root.evaluate(root => {
    const bounds = root.getBoundingClientRect(), failures: string[] = []
    for (const element of [root, ...root.querySelectorAll('*')]) {
      if (!(element instanceof HTMLElement) || !element.checkVisibility({ checkVisibilityCSS: true }) || element.classList.contains('sr-only')) continue
      const rect = element.getBoundingClientRect(), style = getComputedStyle(element)
      if (element.clientWidth && element.scrollWidth > element.clientWidth) failures.push('scroll: ' + (element.id || element.className))
      if (rect.left < bounds.left || rect.right > bounds.right) failures.push('bounds: ' + (element.id || element.className))
      if (element.textContent?.trim() && (['hidden', 'clip'].includes(style.overflowX) || style.textOverflow === 'ellipsis')) failures.push('mask: ' + (element.tagName + ' ' + element.className))
      if (element instanceof HTMLInputElement) {
        const context = document.createElement('canvas').getContext('2d')!; context.font = style.font
        const available = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 20
        if (context.measureText(element.value).width > available) failures.push('input value: ' + element.getAttribute('aria-label'))
      }
      for (const child of element.childNodes) {
        if (child.nodeType !== Node.TEXT_NODE || !child.textContent?.trim()) continue
        const range = document.createRange(); range.selectNodeContents(child)
        for (const text of range.getClientRects()) if (text.left < rect.left || text.right > rect.right || text.left < bounds.left || text.right > bounds.right) failures.push('text: ' + child.textContent)
      }
    }
    return failures
  }), 'strict zero horizontal text/control overflow; no clipping or ellipsis').toEqual([])
}
async function review(page: Page, info: TestInfo, name: string) {
  const fitting = page.locator('.fitting')
  await overflow(fitting); await overflow(page.locator('footer.status'))
  if (await page.locator('.fitting-menu').count()) await overflow(page.locator('.fitting-menu'))
  const size = await fitting.evaluate(element => ({ client: element.clientHeight, scroll: element.scrollHeight }))
  for (let offset = 0; offset < size.scroll; offset += size.client || size.scroll) {
    await fitting.evaluate((element, offset) => { element.scrollTop = offset }, offset)
    const path = info.outputPath('settings-fitting-' + name + '-' + offset + '.png')
    await page.screenshot({ path }); await info.attach(name + '-' + offset, { path, contentType: 'image/png' })
  }
  await fitting.evaluate(element => { element.scrollTop = 0 })
}
type Mode = 'ready' | 'loading' | 'unavailable' | 'safe-error' | 'unknown-error' | 'edit-pending'
type FittingHarness = {
  fittingCalls: Record<string, number>
  releaseLayout: () => void
  releaseEdit: () => void
  searchStarted: Promise<void>
  releaseSearch: () => void
}
async function catalog(page: Page, mode: Mode, holdSearch = false,
  hardpoints: { turret: number | null; launcher: number | null } = { turret: 3, launcher: 2 }) {
  await page.evaluate(async ({ mode, names, holdSearch, hardpoints }) => {
    const path = '/src/lib/workbench/store.svelte.ts', contract = '/src/lib/engine/host-contract.ts'
    const { workbench } = await import(/* @vite-ignore */ path), { HostClientError } = await import(/* @vite-ignore */ contract)
    const harness = window as unknown as FittingHarness
    harness.fittingCalls ??= {}
    let searchStarted!: () => void
    harness.searchStarted = new Promise<void>(resolve => { searchStarted = resolve })
    const call = (name: string) => { harness.fittingCalls[name] = (harness.fittingCalls[name] ?? 0) + 1 }
    const available = <T,>(value: T) => ({ status: 'available' as const, value })
    const layout = { source: 'engine' as const, racks: { high: 3, med: 2, low: 2, rig: 1, sub: 1 }, hardpoints }
    // Synthetic presentation metadata only; real Host acceptance remains mandatory.
    workbench.catalogClient = {
      search: async () => {
        call('search'); searchStarted()
        if (holdSearch) await new Promise<void>(resolve => { harness.releaseSearch = resolve })
        return { source: 'engine', items: [] }
      },
      type: async (typeId: number) => { call('type'); return available({ typeId, name: '設定 {name} <b>$&', englishName: 'Opaque {name} <b>$&', groupId: 0, path: [], ...(typeId === 42 ? { names } : {}) }) },
      layout: async () => {
        call('layout')
        if (mode === 'loading') await new Promise<void>(resolve => { harness.releaseLayout = resolve })
        if (mode === 'unavailable') return { status: 'unavailable', reason: 'private provider unavailability' }
        if (mode === 'safe-error') throw new HostClientError('ENGINE_SCHEMA', 'private process stderr', { secret: 'private' })
        if (mode === 'unknown-error') throw new Error('private exception text')
        return available(layout)
      },
      rack: async () => { call('rack'); if (mode === 'edit-pending') await new Promise<void>(resolve => { harness.releaseEdit = resolve }); return available('high' as const) },
      charges: async () => { call('charges'); return available([99]) },
      states: async () => { call('states'); return available(['offline', 'online', 'active', 'overload'] as import('../../src/lib/engine/types').ModuleState[]) },
      acceptedStates: async () => { call('acceptedStates'); return available(['offline', 'online', 'active', 'overload'] as import('../../src/lib/engine/types').ModuleState[]) },
      inventory: async () => { call('inventory'); return available('drone' as const) },
      requirements: async () => available([]),
    }
    workbench.engineClient = { async evaluateFit() { call('evaluate'); return { items: {}, stats: {}, issues: [] } } }
  }, { mode, names: official.items[0]!.type.names, holdSearch, hardpoints })
  // A previous client's idle tree must not satisfy the later completion check.
  await page.evaluate(() => (window as unknown as FittingHarness).searchStarted)
}

for (const selected of Object.keys(languages) as Language[]) for (const theme of ['dark', 'light']) {
  test(`${selected} ${theme}: fitting counters use locale grouping without replay or input rewriting`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'New keyed fitting surface')
    await page.addInitScript(({ selected, theme }) => {
      localStorage.setItem('fitlab-language', selected); localStorage.setItem('fitlab.theme', theme)
    }, { selected, theme })
    await page.goto('/#library'); await page.locator('.library-row').click()
    // Presentation stress metadata, NOT a realistic hull or computed capacity.
    // Only hardpoint totals are large: the layout still renders exactly nine slots.
    await catalog(page, 'ready', false, { turret: 1234, launcher: 0 })
    await expect(page.locator('#slots .slot')).toHaveCount(9)
    await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts'
      const { workbench } = await import(/* @vite-ignore */ path)
      await workbench.requestEquipmentEdit({ typeId: 42, gesture: 'keyboard', target: { rack: 'high', index: 0 } })
      await workbench.requestEquipmentEdit({ typeId: 100, gesture: 'keyboard', target: { bay: 'cargo' } })
      workbench.editInventory('cargo', { index: 0 }, 1234)
    })
    const headings = page.locator('#slots > .slot-heading'), high = headings.first()
    const numericInput = page.locator('[data-bay="cargo"] input')
    const counters = async (value: Language) => {
      const number = (count: number) => new Intl.NumberFormat(value).format(count)
      await expect(high.locator('.hardpoint').nth(0)).toHaveText('— / ' + number(1234))
      await expect(high.locator('.hardpoint').nth(1)).toHaveText('— / ' + number(0))
      await expect(high.locator('.slot-limits > span').last()).toHaveText(number(1) + ' / ' + number(3))
      await expect(headings.nth(1).locator('.slot-limits > span').last()).toHaveText(number(0) + ' / ' + number(2))
      await expect(numericInput).toHaveValue('1234')
      expect(await numericInput.evaluate(input => (input as HTMLInputElement).valueAsNumber)).toBe(1234)
    }
    await counters(selected)
    const before = await retained(page), alternate: Language = selected === 'de' ? 'ru' : 'de'
    expect(await retained(page)).toBe(before) // No-locale control.
    await locale(page, alternate); await counters(alternate)
    expect(await retained(page)).toBe(before)
    await locale(page, selected); await counters(selected)
    expect(await retained(page)).toBe(before)
    // Additional inventory review capture; existing matrix/overflow declarations stay intact.
    await review(page, info, selected + '-' + theme + '-inventory')

    await catalog(page, 'ready', false, { turret: null, launcher: null })
    await expect(high.locator('.hardpoint')).toHaveText(['— / —', '— / —'])
    await expect(numericInput).toHaveValue('1234')
    const unavailable = await retained(page)
    await locale(page, alternate)
    await expect(high.locator('.hardpoint')).toHaveText(['— / —', '— / —'])
    expect(await retained(page)).toBe(unavailable)
    await locale(page, selected)
    expect(await retained(page)).toBe(unavailable)
  })
}

test('fitting counters delegate small used/total values to the existing number formatter', async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'New keyed fitting surface')
  await page.addInitScript(() => { localStorage.setItem('fitlab-language', 'de') })
  await page.goto('/#library'); await page.locator('.library-row').click()
  await catalog(page, 'ready')
  await expect(page.locator('#slots .slot')).toHaveCount(9)
  const before = await retained(page)
  // Small realistic rack counts cannot exhibit grouping in these seven locales.
  // A reversible formatter marker proves delegation without inventing thousands
  // of modules/slots; screenshots above always use the real Intl formatter.
  const marked = await page.evaluate(async () => {
    const path = '/src/lib/settings/language.svelte.ts', svelte = '/node_modules/svelte/src/index-client.js'
    const { language } = await import(/* @vite-ignore */ path), { tick } = await import(/* @vite-ignore */ svelte)
    const original = language.number
    language.number = (value: number, options?: Intl.NumberFormatOptions) => '⟦' + original.call(language, value, options) + '⟧'
    try {
      language.set('ru'); await tick()
      return [...document.querySelectorAll('#slots > .slot-heading .slot-limits > span:last-child')].map(el => el.textContent?.trim())
    } finally { language.number = original; language.set('de'); await tick() }
  })
  expect(marked).toEqual(['⟦0⟧ / ⟦3⟧', '⟦0⟧ / ⟦2⟧', '⟦0⟧ / ⟦2⟧', '⟦0⟧ / ⟦1⟧', '⟦0⟧ / ⟦1⟧'])
  expect(await retained(page)).toBe(before)
})

test('retained fitting baseline waits for pending catalog search without locale replay', async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'New keyed fitting surface')
  await page.addInitScript(() => {
    localStorage.setItem('fitlab-language', 'ja'); localStorage.setItem('fitlab.theme', 'light')
  })
  await page.goto('/#library'); await page.locator('.library-row').click()
  await expect(page.locator(catalogTree)).toHaveAttribute('aria-busy', 'false')
  const searchesBefore = await page.evaluate(() =>
    (window as unknown as Partial<FittingHarness>).fittingCalls?.search ?? 0)
  await catalog(page, 'ready', true)
  let responseHeld = true
  let readWhileResponseHeld: boolean | undefined
  const baseline = retained(page, () => { readWhileResponseHeld = responseHeld })
  // The response is held, not merely its debounce: a started call is not completion.
  await expect(page.locator(catalogTree)).toHaveAttribute('aria-busy', 'true')
  responseHeld = false
  await page.evaluate(() => (window as unknown as FittingHarness).releaseSearch())
  const before = await baseline
  expect(readWhileResponseHeld, 'retained read must wait for the held search response').toBe(false)
  expect(JSON.parse(before).calls.search).toBe(searchesBefore + 1)
  // No-locale control, followed by the same full retained-state/call assertion.
  expect(await retained(page)).toBe(before)
  await locale(page, 'en'); await locale(page, 'ja')
  expect(await retained(page)).toBe(before)
})

for (const selected of Object.keys(languages) as Language[]) for (const theme of ['dark', 'light']) {
  test(`${selected} ${theme}: fitting surface and retained footer diagnostics`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'New keyed fitting surface')
    await page.addInitScript(({ selected, theme }) => {
      localStorage.setItem('fitlab-language', selected); localStorage.setItem('fitlab.theme', theme)
    }, { selected, theme })
    await page.goto('/#library'); await page.locator('.library-row').click()
    if (theme === 'light') await expect(page.locator('html')).toHaveClass(/light/)
    else await expect(page.locator('html')).not.toHaveClass(/light/)
    const alternate: Language = selected === 'en' ? 'de' : 'en', copy = catalogs[selected]
    const stable = async () => {
      const before = await retained(page)
      await locale(page, alternate); await locale(page, selected)
      expect(await retained(page)).toBe(before)
    }
    await expect(page.locator('.fitting .panel-title')).toContainText(copy['slots.title'])
    await stable(); await review(page, info, selected + '-' + theme + '-fixture')

    await catalog(page, 'loading'); await expect(page.locator('#slots .hint').first()).toHaveText(copy['slots.loading'])
    const loading = await retained(page)
    await locale(page, alternate); await expect(page.locator('#slots .hint').first()).toHaveText(catalogs[alternate]['slots.loading'])
    expect(await retained(page)).toBe(loading); await locale(page, selected)
    await review(page, info, selected + '-' + theme + '-loading')
    await catalog(page, 'unavailable'); await expect(page.locator('#slots .hint').first()).toHaveText(copy['slots.layoutUnavailable'])
    await stable(); await review(page, info, selected + '-' + theme + '-unavailable')
    // Late layout responses must not replace a newer unavailable result.
    await page.evaluate(() => (window as unknown as { releaseLayout: () => void }).releaseLayout())
    await expect(page.locator('#slots .hint').first()).toHaveText(copy['slots.layoutUnavailable'])
    for (const mode of ['safe-error', 'unknown-error'] as const) {
      await catalog(page, mode)
      await expect(page.locator('#slots .hint').first()).toHaveText(mode === 'safe-error' ? t(selected, 'fitting.engineInvalid', { code: 'ENGINE_SCHEMA' }) : copy['fitting.queryFailed'])
      await expect(page.locator('.fitting')).not.toContainText(/private|stderr|secret/)
      await stable(); await review(page, info, selected + '-' + theme + '-' + mode)
    }
    await catalog(page, 'ready')
    await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts'
      const { workbench } = await import(/* @vite-ignore */ path)
      await workbench.requestEquipmentEdit({ typeId: 42, gesture: 'keyboard', target: { rack: 'high', index: 0 } })
      await workbench.requestEquipmentEdit({ typeId: 99, gesture: 'keyboard', target: { moduleTypeId: 42, rack: 'high', index: 0 } })
      await workbench.requestEquipmentEdit({ typeId: 123, gesture: 'keyboard', target: { bay: 'drone' } })
      await workbench.requestEquipmentEdit({ typeId: 100, gesture: 'keyboard', target: { bay: 'cargo' } })
      workbench.editInventory('drone', 123, 3, 2)
      workbench.fit.name = '設定 {name} <b>$&'; workbench.fit.tags = ['タグ {count}']; workbench.fit.notes = 'Opaque <b>$&'
    })
    const module = page.locator('.slot[data-rack="high"][data-index="0"] .module')
    await expect(module).toContainText(officialName(official.items[0]!.type.names, selected)!)
    await expect(module.locator('small')).toHaveText(copy['slots.online'])
    await expect(page.locator('[data-bay="drone"] .drone-count').first()).toHaveText('3')
    await expect(page.locator('[data-bay="drone"] .drone-launch-box[aria-pressed="true"]')).toHaveCount(2)
    await stable(); await review(page, info, selected + '-' + theme + '-inventory')
    await module.press('Shift+F10')
    await expect(page.locator('.fitting-menu')).toHaveAccessibleName(copy['slots.menu'])
    const menuState = await retained(page)
    await locale(page, alternate); await expect(page.locator('.fitting-menu')).toHaveAccessibleName(catalogs[alternate]['slots.menu'])
    expect(await retained(page)).toBe(menuState); await locale(page, selected)
    await review(page, info, selected + '-' + theme + '-module-menu')
    await page.keyboard.press('Escape'); await expect(module).toBeFocused()
    await page.getByRole('button', { name: t(selected, 'slots.rackActions', { rack: copy['slots.high'] }) }).click()
    await stable(); await review(page, info, selected + '-' + theme + '-rack-menu')
    await page.keyboard.press('Escape')
    await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts'
      const { workbench } = await import(/* @vite-ignore */ path)
      await workbench.requestEquipmentEdit({ typeId: 100, gesture: 'keyboard', target: { moduleTypeId: 42, rack: 'high', index: 0 } })
    })
    await expect(page.locator('#message')).toContainText(copy['fitting.incompatibleAmmo'])
    const rejected = await retained(page)
    await locale(page, alternate); await expect(page.locator('#message')).toContainText(catalogs[alternate]['fitting.incompatibleAmmo'])
    expect(await retained(page)).toBe(rejected); await locale(page, selected)
    await review(page, info, selected + '-' + theme + '-rejected')
    await catalog(page, 'edit-pending')
    await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts'
      const { workbench } = await import(/* @vite-ignore */ path)
      void workbench.requestEquipmentEdit({ typeId: 43, gesture: 'keyboard', target: { rack: 'high', index: 1 } })
    })
    await expect(page.locator('#message')).toHaveText(t(selected, 'fitting.pending', { typeId: 43 }))
    const pending = await retained(page)
    await locale(page, alternate); await expect(page.locator('#message')).toHaveText(t(alternate, 'fitting.pending', { typeId: 43 }))
    expect(await retained(page)).toBe(pending); await locale(page, selected)
    await review(page, info, selected + '-' + theme + '-pending')
    await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts'
      const { workbench } = await import(/* @vite-ignore */ path)
      const original = Storage.prototype.setItem
      Storage.prototype.setItem = function(key, value) { if (key === 'newfitlab.gui.fixture-drafts.v1') throw new Error('private storage denial'); return original.call(this, key, value) }
      workbench.undo()
    })
    await expect(page.locator('#message')).toHaveText(t(selected, 'fitting.cancelledNotice', { message: copy['fitting.storageFailed'] }))
    const mixed = await retained(page)
    await locale(page, alternate); await expect(page.locator('#message')).toHaveText(t(alternate, 'fitting.cancelledNotice', { message: catalogs[alternate]['fitting.storageFailed'] }))
    expect(await retained(page)).toBe(mixed); await locale(page, selected)
    await page.evaluate(() => (window as unknown as { releaseEdit: () => void }).releaseEdit())
    await expect(page.locator('#message')).toHaveText(t(selected, 'fitting.cancelledNotice', { message: copy['fitting.storageFailed'] }))
    await review(page, info, selected + '-' + theme + '-mixed-cancelled')
    await expect(page.locator('#editor-page h1 b')).toHaveCount(0)
    await expect(page.locator('.bay-config-item > span b')).toHaveCount(0)
  })
}
