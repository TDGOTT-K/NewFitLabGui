import { readFile } from 'node:fs/promises'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { fixtureElectron as _electron } from '../helpers/fixture-electron'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { t } from '../../src/lib/i18n/keyed/messages'
import { renamePlan } from '../helpers/plan-name'
import { PLAN_LAYOUT_KEY, type PlanLayout } from '../../src/lib/loadouts/layout'
import { cleanupActiveOwnedElectron, runOwnedElectron } from '../helpers/owned-electron'

test.afterEach(cleanupActiveOwnedElectron)

// Isolated synthetic GUI records and application responses.
const plans = [
  { id: 'synthetic-a', name: 'Opaque <b>{name} $&</b>', items: [{ typeId: 19540, kind: 'implant', slot: 1 }] },
  { id: 'synthetic-b', name: 'Second basic plan', items: [] },
]
async function setup(page: Page, locale: Language = 'en', theme = 'dark') {
  await page.addInitScript(({ plans, locale, theme }) => {
    localStorage.setItem('fitlab-language', locale); localStorage.setItem('fitlab.theme', theme)
    localStorage.setItem('newfitlab.gui.loadouts.v1', JSON.stringify({ version: 1, revision: 3, plans }))
  }, { plans, locale, theme })
  await page.goto('/#library'); await page.locator('.library-row').first().click()
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', draftPath = '/src/lib/loadouts/draft.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const { loadoutDrafts } = await import(/* @vite-ignore */ draftPath)
    loadoutDrafts.fitting.plan = { id: 'dirty', name: 'Retained unsaved editor', items: [] }
    loadoutDrafts.fitting.baseline = ''; loadoutDrafts.fitting.baseRevision = 3
    const state = window as unknown as { fail: boolean; pending: boolean; release?: () => void; requests: unknown[]; dismissed: boolean[] }
    state.fail = false; state.pending = false; state.requests = []; state.dismissed = []
    workbench.catalogClient = { source: 'engine',
      search: async () => ({ source: 'engine', items: [] }), type: async () => ({ status: 'unavailable', reason: 'synthetic' }),
      loadout: async () => ({ status: 'available', value: { kind: 'implant', slot: 1 } }),
      rack: async () => ({ status: 'unavailable', reason: 'synthetic' }), charges: async () => ({ status: 'available', value: [] }),
      requirements: async () => ({ status: 'available', value: [] }),
    }
    workbench.engineClient = { evaluateFit: async (input: unknown) => {
      state.requests.push(structuredClone(input)); state.dismissed.push(!document.querySelector('#plan-picker:popover-open'))
      if (state.pending) await new Promise<void>(resolve => { state.release = resolve })
      if (state.fail) throw new Error('private path token stderr')
      return { schemaVersion: 'fit-eval-v1', stats: { 'hp.shield': 123 }, items: {}, issues: [] }
    } }
  })
}
async function snapshot(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', draftPath = '/src/lib/loadouts/draft.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const { loadoutDrafts } = await import(/* @vite-ignore */ draftPath)
    return JSON.parse(JSON.stringify({ fitting: workbench.fitting, fit: workbench.fit, past: workbench.past, future: workbench.future,
      draft: loadoutDrafts.fitting.plan, baseline: loadoutDrafts.fitting.baseline, revision: loadoutDrafts.fitting.baseRevision,
      other: loadoutDrafts.characters.plan, library: localStorage.getItem('newfitlab.gui.loadouts.v1') }))
  })
}
const menu = (page: Page) => page.locator('#plan-picker')

for (const theme of ['dark', 'light']) {
  test(`saved plan explanation is read-only and owned by its visible picker option (${theme})`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    await setup(page, 'en', theme)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    const now = Date.now()
    await page.clock.install({ time: now })
    await page.clock.pauseAt(now + 10_000)
    const before = await snapshot(page)
    const requestCount = () => page.evaluate(() => (window as unknown as { requests: unknown[] }).requests.length)
    const requestBefore = await requestCount()
    const trigger = page.locator('#implant-config')
    await trigger.press('Enter')
    const row = menu(page).locator('[data-plan-id="synthetic-a"]')
    const tooltip = menu(page).getByRole('tooltip')
    await row.hover()
    const content = tooltip.locator('.plan-affix-preview-content')
    const lock = tooltip.locator('.explain-lock')
    await expect(tooltip).toHaveCSS('pointer-events', 'none')
    await expect(lock).toHaveText(t('en', 'planPicker.hoverToLock'))
    await expect(content).toHaveText(t('en', 'loadouts.benefitsUnavailable'))
    await expect(tooltip.locator('strong')).toHaveText(plans[0]!.name)
    await expect(row).toHaveAttribute('aria-describedby', 'plan-affix-explanation')
    const aura = menu(page).locator('.lock-aura')
    const orbit = aura.locator('.gold-orbit'), head = aura.locator('.liquid-head')
    const tail = aura.locator('.liquid-tail ellipse')
    await expect(aura).toHaveCSS('pointer-events', 'none')
    await expect(orbit).toHaveCSS('stroke', 'rgb(201, 164, 90)')
    await expect(orbit).toHaveCSS('opacity', '0.65')
    await expect(head).toHaveCSS('fill', 'rgb(255, 241, 178)')
    await expect(tail).toHaveCount(15)
    await expect(tail.last()).toHaveCSS('fill', 'rgb(233, 184, 77)')
    const box = (await tooltip.boundingBox())!
    const end = (await tail.last().boundingBox())!
    expect(end.x + end.width / 2).toBeCloseTo(box.x + box.width / 2 - 42, 0)
    expect(end.y + end.height / 2).toBeCloseTo(box.y, 0)
    // The head starts at twelve o'clock. Allow one frame along each edge.
    for (const [x, y] of [[.5, 0], [1, .5], [.5, 1], [0, .5]] as const) {
      const dot = (await head.boundingBox())!
      expect(Math.abs(dot.x + dot.width / 2 - box.x - x * box.width)).toBeLessThan(x === .5 ? 20 : 1)
      expect(Math.abs(dot.y + dot.height / 2 - box.y - y * box.height)).toBeLessThan(y === .5 ? 20 : 1)
      await page.clock.runFor(200)
    }
    await expect(tooltip).toHaveAttribute('data-mode', 'locked')
    const finish = (await head.boundingBox())!
    expect(finish.x + finish.width / 2).toBeCloseTo(box.x + box.width / 2, 0)
    expect(finish.y + finish.height / 2).toBeCloseTo(box.y, 0)
    await expect(orbit).toHaveCSS('stroke', 'rgb(227, 191, 113)')
    await expect(orbit).toHaveCSS('opacity', '0.95')
    await expect(head).toHaveCSS('opacity', '0')
    await expect(aura.locator('.liquid-tail')).toHaveCSS('opacity', '0')
    await expect(lock).toHaveText(t('en', 'planPicker.locked'))
    await expect(tooltip).toHaveCSS('pointer-events', 'auto')
    await expect(tooltip).toHaveCSS('width', '320px')
    await expect(tooltip).toHaveCSS('max-height', '440px')
    await expect(tooltip).toHaveCSS('overflow-y', 'hidden')
    await expect(tooltip).toHaveCSS('flex-direction', 'column')
    await expect(tooltip.locator('strong')).toHaveCSS('flex-shrink', '0')
    await expect(lock).toHaveCSS('flex-shrink', '0')
    await expect(content).toHaveCSS('overflow-y', 'auto')
    await expect(content).toHaveCSS('padding', '10px 14px')
    await expect(content).toHaveCSS('overscroll-behavior-y', 'contain')
    await expect(content).toHaveCSS('scrollbar-width', 'thin')
    await tooltip.locator('.explain-bridge').hover()
    await page.clock.fastForward(120)
    await tooltip.hover()
    await content.dispatchEvent('scroll')
    await page.clock.fastForward(120)
    await expect(tooltip).toBeVisible()
    await menu(page).locator('input').hover()
    await page.clock.fastForward(60)
    await menu(page).locator('.loadout-clear').hover()
    await page.clock.fastForward(119)
    await expect(tooltip).toBeVisible()
    await page.clock.fastForward(1)
    await expect(tooltip).toHaveCount(0)
    await expect(aura).toHaveCount(0)

    await expect(row).not.toHaveAttribute('aria-describedby')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await row.hover()
    await expect(head).toHaveCSS('display', 'none')
    await expect(aura.locator('.liquid-tail')).toHaveCSS('display', 'none')
    await expect(orbit).toHaveCSS('opacity', '0.35')
    await page.clock.runFor(400)
    expect(await orbit.evaluate(node => Number(getComputedStyle(node).opacity))).toBeCloseTo(.65, 1)
    await row.focus()
    await expect(tooltip).toHaveAttribute('data-mode', 'focus')
    await expect(orbit).toHaveCSS('opacity', '0.95')
    await page.keyboard.press('Escape')
    await expect(tooltip).toHaveCount(0)
    await expect(row).not.toHaveAttribute('aria-describedby')
    await expect(row).toBeFocused()
    await expect(menu(page)).toBeVisible()
    await menu(page).locator('[data-plan-id="synthetic-b"]').focus()
    await expect(tooltip.locator('strong')).toHaveText(plans[1]!.name)
    await expect(content).toHaveText(t('en', 'loadouts.benefitsUnavailable'))
    await menu(page).locator('input').fill('no result')
    await expect(tooltip).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()
    await expect(menu(page)).toBeHidden()
    expect(await snapshot(page)).toEqual(before)
    expect(await requestCount()).toBe(requestBefore)
  })
}

test('saved explanations follow the exact option and retire on owner or calculation changes', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await setup(page)
  await page.evaluate(() => {
    const key = 'newfitlab.gui.loadouts.v1', data = JSON.parse(localStorage.getItem(key)!)
    data.plans[1].items = data.plans[0].items
    localStorage.setItem(key, JSON.stringify(data))
  })
  const before = await snapshot(page)
  await page.locator('#implant-config').press('Enter')
  const picker = menu(page), tooltip = picker.getByRole('tooltip')
  const a = picker.locator('[data-plan-id="synthetic-a"]'), b = picker.locator('[data-plan-id="synthetic-b"]')
  await a.focus()
  await expect(tooltip.locator('strong')).toHaveText(plans[0]!.name)
  await b.focus()
  await expect(tooltip.locator('strong')).toHaveText(plans[1]!.name)
  await expect(a).not.toHaveAttribute('aria-describedby')
  await expect(b).toHaveAttribute('aria-describedby', 'plan-affix-explanation')
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    workbench.computation.invalidate()
  })
  await expect(tooltip).toHaveCount(0)
  await expect(b).not.toHaveAttribute('aria-describedby')

  await a.focus()
  await expect(tooltip).toBeVisible()
  await picker.locator('input').dispatchEvent('pointerdown')
  await expect(tooltip).toHaveCount(0)
  await b.focus()
  await expect(tooltip).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('scroll')))
  await expect(tooltip).toHaveCount(0)
  await a.focus()
  await expect(tooltip).toBeVisible()
  await page.setViewportSize({ width: 980, height: 400 })
  await expect(tooltip).toHaveCount(0)
  await b.focus()
  await expect(tooltip).toHaveCSS('max-height', '384px')
  await b.evaluate(node => node.setAttribute('hidden', ''))
  await expect(tooltip).toHaveCount(0)
  await expect(b).not.toHaveAttribute('aria-describedby')
  await a.focus()
  await expect(tooltip).toBeVisible()
  await a.evaluate(node => node.remove())
  await expect(tooltip).toHaveCount(0)
  await expect(picker).toBeVisible()
  expect(await snapshot(page)).toEqual(before)
})

test('the focused explanation follows keyboard scrolling in an overflowing plan picker', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await setup(page)
  await page.evaluate(() => {
    const key = 'newfitlab.gui.loadouts.v1', data = JSON.parse(localStorage.getItem(key)!)
    for (let i = 0; i < 20; i++) data.plans.push({ id: `scroll-${i}`, name: `Scroll plan ${i}`, items: [] })
    localStorage.setItem(key, JSON.stringify(data))
  })
  const picker = menu(page)
  const row = (index: number) => picker.locator(`[data-plan-id="scroll-${index}"]`)
  const tooltip = picker.getByRole('tooltip')
  await page.locator('#implant-config').press('Enter')
  await picker.locator('.loadout-clear').focus()
  for (let i = 0; i < 22; i++) await page.keyboard.press('ArrowDown')
  await expect(row(19)).toBeFocused()
  await expect.poll(() => picker.evaluate(node => node.scrollTop)).toBeGreaterThan(0)
  await expect(tooltip).toHaveAttribute('data-mode', 'focus')
  await expect(tooltip.locator('strong')).toHaveText('Scroll plan 19')
  await expect(row(19)).toHaveAttribute('aria-describedby', 'plan-affix-explanation')
  await picker.evaluate(async node => {
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    node.scrollTop -= 1
  })
  await expect(tooltip).toHaveCount(0)
  await expect(row(19)).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(row(18)).toBeFocused()
  await expect(tooltip.locator('strong')).toHaveText('Scroll plan 18')
  await picker.evaluate(node => { node.scrollTop = 0 })
  await expect(tooltip).toHaveCount(0)
  await expect(row(18)).toBeFocused()
})

for (const locale of Object.keys(languages) as Language[]) for (const theme of ['dark', 'light']) {
  test(`quick plan picker ${locale}/${theme}: local rows, search, keyboard, Escape and Manage`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    await setup(page, locale, theme)
    const before = await snapshot(page), trigger = page.locator('#implant-config')
    await trigger.press('Enter')
    await expect(trigger).toHaveAttribute('aria-expanded', 'true')
    await expect(menu(page).getByRole('textbox', { name: t(locale, 'planPicker.searchLabel') })).toBeFocused()
    await expect(menu(page).locator('[data-plan-id="synthetic-a"]')).toHaveText(plans[0]!.name)
    await expect(menu(page).locator('[data-plan-id="synthetic-a"] b')).toHaveCount(0)
    for (const row of await menu(page).locator('[data-plan-id]').all()) await expect(row).toHaveAttribute('aria-checked', 'false')
    await menu(page).locator('input').fill('  SECOND ')
    await expect(menu(page).locator('[data-plan-id="synthetic-a"]')).toBeHidden()
    await expect(menu(page).locator('[data-plan-id="synthetic-b"]')).toBeVisible()
    await page.keyboard.press('ArrowDown'); await expect(menu(page).locator('.loadout-clear')).toBeFocused()
    await page.keyboard.press('ArrowDown'); await expect(menu(page).locator('[data-plan-id="synthetic-b"]')).toBeFocused()
    const preview = menu(page).getByRole('tooltip')
    await expect(preview.locator('.explain-lock')).toHaveText(t(locale, 'planPicker.locked'))
    await expect(preview.locator('.plan-affix-preview-content')).toHaveText(t(locale, 'loadouts.benefitsUnavailable'))
    await page.keyboard.press('ArrowDown'); await expect(menu(page).locator('.loadout-manage')).toBeFocused()
    await page.keyboard.press('ArrowDown'); await expect(menu(page).locator('.loadout-clear')).toBeFocused()
    await page.keyboard.press('ArrowUp'); await expect(menu(page).locator('.loadout-manage')).toBeFocused()
    await menu(page).locator('input').fill('not a match')
    await expect(menu(page).locator('button:visible')).toHaveCount(2)
    // The active old function adds no invented empty/no-match message.
    await expect(menu(page).getByRole('alert')).toHaveCount(0)
    expect(await snapshot(page)).toEqual(before)
    await page.keyboard.press('Escape'); await expect(menu(page)).toBeHidden(); await expect(trigger).toBeFocused()
    await trigger.click(); await expect(menu(page).locator('input')).toHaveValue('')
    await menu(page).locator('.loadout-manage').click()
    await expect(menu(page)).toBeHidden(); await expect(page.locator('.loadout-dialog')).toBeVisible()
    await expect(page.locator('.loadout-dialog .plan-name-row h2')).toHaveText('Retained unsaved editor')
    expect(await snapshot(page)).toEqual(before)
    await page.keyboard.press('Escape'); await expect(trigger).toBeFocused()
  })
}

test('quick picker saved/Clear use existing complete-candidate path and leave library and editor independent', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await setup(page)
  const before = await snapshot(page)
  await page.locator('#implant-config').click(); await menu(page).locator('[data-plan-id="synthetic-a"]').click()
  await expect(menu(page)).toBeHidden()
  await expect.poll(async () => (await snapshot(page)).fitting.input.implants).toEqual([19540])
  const applied = await snapshot(page)
  expect(applied.library).toBe(before.library); expect(applied.draft).toEqual(before.draft); expect(applied.other).toEqual(before.other)
  expect(await page.evaluate(() => (window as unknown as { dismissed: boolean[] }).dismissed.at(-1))).toBe(true)
  await page.locator('#implant-config').click()
  await expect(menu(page).locator('[data-plan-id="synthetic-a"]')).toHaveAttribute('aria-checked', 'true')
  await expect(menu(page).locator('.loadout-clear')).toHaveAttribute('aria-checked', 'false')
  await menu(page).locator('.loadout-clear').click()
  await expect.poll(async () => (await snapshot(page)).fitting.input.implants).toEqual([])
  expect((await snapshot(page)).draft).toEqual(before.draft)
  expect((await snapshot(page)).library).toBe(before.library)
  await page.locator('#undo').click(); expect((await snapshot(page)).fitting.input.implants).toEqual([19540])
})

test('applied plan follows explicit identity through edits, source changes, and history', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await setup(page)
  const trigger = page.locator('#implant-config')
  const caption = trigger.locator('.pilot-name')
  const row = (id: string) => menu(page).locator(`[data-plan-id="${id}"]`)
  await page.evaluate(() => {
    const key = 'newfitlab.gui.loadouts.v1', data = JSON.parse(localStorage.getItem(key)!)
    data.plans[1].items = structuredClone(data.plans[0].items)
    localStorage.setItem(key, JSON.stringify(data))
  })
  await trigger.click(); await row('synthetic-a').click()
  await expect(caption).toHaveText(plans[0]!.name)
  await trigger.click()
  await expect(row('synthetic-a')).toHaveAttribute('aria-checked', 'true')
  await expect(row('synthetic-b')).toHaveAttribute('aria-checked', 'false')
  await row('synthetic-b').click()
  await expect(caption).toHaveText(plans[1]!.name)
  await page.locator('#undo').click(); await expect(caption).toHaveText(plans[0]!.name)
  await page.locator('#redo').click(); await expect(caption).toHaveText(plans[1]!.name)

  await trigger.click(); await menu(page).locator('.loadout-manage').click()
  const editor = page.locator('.loadout-dialog')
  await editor.locator('[data-plan-id="synthetic-b"]').click()
  await page.locator('.plan-confirm[open]').getByRole('button', { name: t('en', 'workbenchTitle.cancel'), exact: true }).click()
  await expect(caption).toHaveText(plans[1]!.name)
  await editor.locator('[data-plan-id="synthetic-b"]').click()
  await page.locator('.plan-confirm[open]').getByRole('button', { name: t('en', 'characters.confirm'), exact: true }).click()
  await renamePlan(editor, 'en', 'Customized fitting only')
  await editor.getByRole('button', { name: t('en', 'loadouts.apply'), exact: true }).click()
  await expect(caption).toHaveText('Customized fitting only')

  const update = async (remove: boolean) => page.evaluate(async remove => {
    const path = '/src/lib/loadouts/model.ts'
    const { readPlans, writePlans } = await import(/* @vite-ignore */ path)
    const read = readPlans(localStorage)
    const next = remove ? read.data.plans.slice(0, 1) : [read.data.plans[0], { ...read.data.plans[1], name: 'Updated saved source' }]
    if (!writePlans(localStorage, read.data, next).ok) throw new Error('Synthetic library write failed')
  }, remove)
  await update(false)
  await trigger.click()
  await expect(row('synthetic-b')).toHaveAttribute('aria-checked', 'true')
  await expect(row('synthetic-b')).toContainText(t('en', 'planPicker.customized'))
  await expect(row('synthetic-b')).not.toContainText(t('en', 'planPicker.updated'))
  await page.keyboard.press('Escape')
  await page.locator('#undo').click()
  await expect(caption).toHaveText(plans[1]!.name)
  await trigger.click()
  await expect(row('synthetic-b')).toContainText(t('en', 'planPicker.updated'))
  await page.keyboard.press('Escape')
  await update(true)
  await trigger.click()
  await expect(row('synthetic-b')).toHaveCount(0)
  await expect(menu(page).locator('[aria-checked="true"]')).toHaveCount(0)
  await expect(caption).toHaveText(plans[1]!.name)
  await page.keyboard.press('Escape')
})

test('Save As New keeps the applied original until the acknowledged copy is explicitly applied', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await setup(page)
  const trigger = page.locator('#implant-config')
  const caption = trigger.locator('.pilot-name')
  await trigger.click()
  await menu(page).locator('[data-plan-id="synthetic-a"]').click()
  await expect(caption).toHaveText(plans[0]!.name)
  const before = await snapshot(page)

  await trigger.click()
  await menu(page).locator('.loadout-manage').click()
  const editor = page.locator('.loadout-dialog')
  await editor.locator('[data-plan-id="synthetic-a"]').click()
  await page.locator('.plan-confirm[open]').getByRole('button', { name: t('en', 'characters.confirm'), exact: true }).click()
  await editor.getByRole('button', { name: t('en', 'loadouts.moreActions'), exact: true }).click()
  await editor.getByRole('menuitem', { name: t('en', 'loadouts.saveAsNew'), exact: true }).click()
  await expect(editor.locator('.plan-action-status')).toContainText(
    t('en', 'loadouts.savedAsNew', { name: plans[0]!.name + ' · 副本' }),
  )
  const saved = await snapshot(page)
  const library = JSON.parse(saved.library)
  expect(library.plans.slice(0, -1)).toEqual(plans)
  expect(saved.draft.id).not.toBe(plans[0]!.id)
  expect(saved.draft.items).toEqual(plans[0]!.items)
  expect(library.versions[saved.draft.id]).toEqual({ created: 4, changed: 4 })
  expect(saved.fitting).toEqual(before.fitting)
  expect(saved.past).toEqual(before.past)

  await editor.getByRole('button', { name: t('en', 'loadouts.apply'), exact: true }).click()
  await expect(editor).toBeHidden()
  await expect(caption).toHaveText(saved.draft.name)
  expect((await snapshot(page)).fitting.appliedPlan).toEqual({
    plan: saved.draft, source: library.versions[saved.draft.id], customized: false,
  })
  await trigger.click()
  await expect(menu(page).locator('[data-plan-id="synthetic-a"]')).toHaveAttribute('aria-checked', 'false')
  await expect(menu(page).locator('[data-plan-id="' + saved.draft.id + '"]')).toHaveAttribute('aria-checked', 'true')
})

test('native Save reopens the applied plan on restart with its local source', async ({ baseURL }, info) => {
  test.skip(info.project.name !== 'new')
  const root = mkdtempSync(join(tmpdir(), 'newfitlab-applied-plan-native-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined &&
    !['ELECTRON_RUN_AS_NODE', 'FITLAB_ENGINE_DLL', 'FITLAB_MARKET_CONSENT'].includes(entry[0])))
  env.FITLAB_DEV_URL = baseURL!
  env.FITLAB_GUI_DATA_ROOT = root
  env.FITLAB_ENGINE_EXECUTABLE = '__unavailable_applied_plan_synthetic_engine__'
  const title = (page: Page) => page.locator('#implant-config .pilot-name')
  const launch = () => _electron.launch({ args: ['.'], env })
  await runOwnedElectron(launch, async (app, process) => {
    const page = await app.firstWindow()
    await page.waitForURL(url => url.origin === new URL(baseURL!).origin)
    await expect(page.locator('#new-personal-fit')).toBeVisible()
    const fit = { id: 'personal-00000000-0000-0000-0000-000000000261', name: 'Synthetic restart fit', notes: '', tags: [],
      characterName: '', request: { schemaVersion: 'fit-eval-v1', hullTypeId: 587, modules: [], drones: [],
        implants: [], boosters: [], skills: { defaultLevel: 0, levels: {} } } }
    expect(await page.evaluate(fit => (window as unknown as { fitlabPersonalFits: { save(fit: unknown): Promise<unknown> } }).fitlabPersonalFits.save(fit), fit)).toMatchObject({ ok: true })
    await page.evaluate(plans => {
      localStorage.setItem('fitlab-language', 'en')
      localStorage.setItem('newfitlab.gui.loadouts.v1', JSON.stringify({ version: 1, revision: 3, plans }))
    }, plans)
    await page.reload()
    await expect(page.locator('#editor-page h1')).toHaveText(fit.name)
    await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts'
      const { workbench } = await import(/* @vite-ignore */ path)
      workbench.catalogClient = { ...workbench.catalogClient, loadout: async () => ({ status: 'available', value: { kind: 'implant', slot: 1 } }) }
      workbench.engineClient = { evaluateFit: async () => ({ schemaVersion: 'fit-eval-v1', stats: { 'hp.shield': 123 }, items: {}, issues: [] }) }
    })
    await page.locator('#implant-config').click(); await menu(page).locator('[data-plan-id="synthetic-a"]').click()
    await expect(title(page)).toHaveText(plans[0]!.name)
    const disk = join(root, 'newfitlab-gui', 'personal-fits.v1.json')
    expect(JSON.parse(await readFile(disk, 'utf8')).fits[0]).toEqual(fit)
    await page.locator('#save-fit').click()
    await expect(page.locator('#save')).toHaveText(t('en', 'personal.saved'))
    const saved = JSON.parse(await readFile(disk, 'utf8')).fits[0]
    expect(saved.appliedPlan).toEqual({ plan: plans[0], source: { created: 0, changed: 0 }, customized: false })
    expect(saved.request).toEqual({ ...fit.request, implants: [19540] })
    const closed = app.waitForEvent('close'); await page.locator('.window-close').click(); await closed; await process.waitForExit()
    expect(process.exitCode).toBe(0)
  })
  await runOwnedElectron(launch, async (app, process) => {
    const page = await app.firstWindow()
    await page.waitForURL(url => url.origin === new URL(baseURL!).origin)
    await expect(title(page)).toHaveText(plans[0]!.name)
    await page.locator('#implant-config').click()
    await expect(menu(page).locator('[data-plan-id="synthetic-a"]')).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('Escape')
    const closed = app.waitForEvent('close'); await page.locator('.window-close').click(); await closed; await process.waitForExit()
    expect(process.exitCode).toBe(0)
  })
})

test('quick picker searches nested folder paths and reads the current layout on reopen', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await setup(page, 'fr')
  const layout: PlanLayout = { version: 1, revision: 5, folders: ['Flotte/Éclaireurs'], assignments: [
    { planId: 'synthetic-a', path: 'Flotte/Éclaireurs' },
    { planId: 'unrelated-plan', path: 'Flotte/Éclaireurs' },
  ] }
  const setLayout = (raw: string) => page.evaluate(({ key, raw }) => localStorage.setItem(key, raw), { key: PLAN_LAYOUT_KEY, raw })
  await setLayout(JSON.stringify(layout))
  const before = await snapshot(page), trigger = page.locator('#implant-config'), picker = menu(page)
  await trigger.click()
  const search = picker.getByRole('textbox', { name: t('fr', 'planPicker.searchLabel') })
  await expect(search).toBeFocused()
  await search.fill('  FLOTTE/ÉCLAIR  ')
  await expect(picker.locator('[data-plan-id]:visible')).toHaveCount(1)
  await expect(picker.locator('[data-plan-id="synthetic-a"]')).toBeVisible()
  await page.keyboard.press('Escape')
  const updated = JSON.stringify({ ...layout, revision: 6, assignments: [{ planId: 'synthetic-b', path: 'Flotte/Éclaireurs' }] })
  await setLayout(updated)
  await trigger.click()
  await expect(search).toHaveValue('')
  await search.fill('flotte/éclair')
  await expect(picker.locator('[data-plan-id]:visible')).toHaveCount(1)
  await expect(picker.locator('[data-plan-id="synthetic-b"]')).toBeVisible()
  await page.keyboard.press('Escape')
  expect(await page.evaluate(key => localStorage.getItem(key), PLAN_LAYOUT_KEY)).toBe(updated)
  expect(await snapshot(page)).toEqual(before)
})

for (const layoutFailure of ['corrupt', 'unavailable'] as const) {
  test(`quick picker ${layoutFailure} layout preserves name search and stored bytes`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    await setup(page)
    const raw = '{"version":2,"futureField":"retain exactly"}'
    await page.evaluate(({ key, raw, layoutFailure }) => {
      localStorage.setItem(key, raw)
      if (layoutFailure === 'unavailable') {
        const getItem = Storage.prototype.getItem
        Storage.prototype.getItem = function (name) {
          if (name === key) throw new Error('private path token stderr')
          return getItem.call(this, name)
        }
      }
    }, { key: PLAN_LAYOUT_KEY, raw, layoutFailure })
    const before = await snapshot(page), picker = menu(page)
    await page.locator('#implant-config').click()
    await expect(picker.getByRole('alert')).toHaveText(t('en', layoutFailure === 'corrupt' ? 'loadouts.layoutCorrupt' : 'loadouts.layoutUnavailable'))
    await picker.getByRole('textbox').fill('second')
    await expect(picker.locator('[data-plan-id="synthetic-a"]')).toBeHidden()
    await expect(picker.locator('[data-plan-id="synthetic-b"]')).toBeVisible()
    await page.keyboard.press('Escape')
    expect(await page.evaluate(key => localStorage[key], PLAN_LAYOUT_KEY)).toBe(raw)
    expect(await snapshot(page)).toEqual(before)
  })
}

test('quick picker read errors preserve bytes and hide private exception details', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await setup(page)
  await page.evaluate(() => localStorage.setItem('newfitlab.gui.loadouts.v1', '{broken'))
  const before = await snapshot(page)
  await page.locator('#implant-config').click()
  await expect(menu(page).getByRole('alert')).toHaveText(t('en', 'loadouts.libraryCorrupt'))
  await expect(menu(page).locator('button')).toHaveCount(1)
  await expect(menu(page).locator('.loadout-manage')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('.loadout-dialog')).toBeVisible()
  await expect(page.locator('.loadout-dialog .plan-name-row h2')).toHaveText('Retained unsaved editor')
  expect(await snapshot(page)).toEqual(before)
  await page.keyboard.press('Escape')
  await expect(page.locator('.loadout-dialog')).toBeHidden()
  await page.evaluate(() => {
    const original = Storage.prototype.getItem
    Storage.prototype.getItem = function(key) { if (key === 'newfitlab.gui.loadouts.v1') throw new Error('private path token stderr'); return original.call(this, key) }
  })
  await page.locator('#implant-config').click()
  await expect(menu(page).getByRole('alert')).toHaveText(t('en', 'loadouts.libraryUnavailable'))
  await expect(menu(page)).not.toContainText(/private|path|token|stderr/)
})

test('quick picker successfully empty library retains Clear/Manage without an invented empty message', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await setup(page)
  await page.evaluate(() => localStorage.setItem('newfitlab.gui.loadouts.v1', JSON.stringify({ version: 1, revision: 0, plans: [] })))
  const before = await snapshot(page)
  await page.locator('#implant-config').click()
  await expect(menu(page).locator('input')).toBeFocused()
  await expect(menu(page).locator('[data-plan-id]')).toHaveCount(0)
  await expect(menu(page).locator('button:visible')).toHaveCount(2)
  await expect(menu(page).getByRole('alert')).toHaveCount(0)
  expect(await snapshot(page)).toEqual(before)
})

for (const failure of ['library-conflict', 'engine', 'metadata', 'immutable', 'owner-change'] as const) {
  test(`quick picker ${failure} cannot replace the fit or retained editor`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    await setup(page)
    if (failure === 'immutable') await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts'; (await import(/* @vite-ignore */ path)).workbench.fitting.share = { format: 'EVF4', name: 'Immutable', hullTypeId: 587 }
    })
    await page.locator('#implant-config').click(); await expect(menu(page).locator('input')).toBeFocused()
    if (failure === 'library-conflict') await page.evaluate(() => {
      const key = 'newfitlab.gui.loadouts.v1', data = JSON.parse(localStorage.getItem(key)!); data.revision++; localStorage.setItem(key, JSON.stringify(data))
    })
    if (failure === 'engine') await page.evaluate(() => { (window as unknown as { fail: boolean }).fail = true })
    if (failure === 'metadata') await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts'; (await import(/* @vite-ignore */ path)).workbench.catalogClient.loadout = async () => ({ status: 'unavailable', reason: 'synthetic' })
    })
    const before = await snapshot(page)
    if (failure === 'owner-change') {
      await page.evaluate(async () => { const path = '/src/lib/workbench/store.svelte.ts'; (await import(/* @vite-ignore */ path)).workbench.revision++ })
      await expect(menu(page)).toBeHidden()
    } else if (failure === 'immutable') await expect(menu(page).locator('[data-plan-id="synthetic-a"]')).toBeDisabled()
    else {
      await menu(page).locator('[data-plan-id="synthetic-a"]').click()
      await expect(page.locator('#implant-config')).toBeEnabled()
      await expect(page.locator('#message')).toContainText(t('en', failure === 'library-conflict' ? 'loadouts.conflict' : failure === 'metadata' ? 'loadouts.invalid' : 'fitting.queryFailed'))
    }
    expect(await snapshot(page)).toEqual(before)
  })
}

test('quick picker outside/hash dismissal and retained dirty Manage cancellation do not discard the plan', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await setup(page)
  const before = await snapshot(page)
  await page.locator('#implant-config').click()
  await page.locator('#editor-page h1').click()
  await expect(menu(page)).toBeHidden()
  await page.locator('#implant-config').click(); await menu(page).locator('.loadout-manage').click()
  await page.keyboard.press('Escape'); await page.locator('#fit-library').click()
  await expect(page.locator('.plan-confirm[open]')).toBeVisible()
  await page.locator('.plan-confirm[open]').getByRole('button', { name: t('en', 'workbenchTitle.cancel'), exact: true }).click()
  await expect(page.locator('.plan-confirm[open]')).toHaveCount(0)
  await expect(page.locator('#editor-page')).toBeVisible()
  expect(await snapshot(page)).toEqual(before)
  await page.locator('#implant-config').click()
  await page.evaluate(() => { location.hash = '#settings' })
  await expect(menu(page)).toHaveCount(0)
})

test('quick picker pending admission canceled by leaving cannot commit late', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await setup(page)
  await page.evaluate(() => { (window as unknown as { pending: boolean }).pending = true })
  const before = await snapshot(page)
  await page.locator('#implant-config').click(); await menu(page).locator('[data-plan-id="synthetic-a"]').click()
  await expect.poll(() => page.evaluate(() => typeof (window as unknown as { release?: unknown }).release)).toBe('function')
  await page.evaluate(() => { location.hash = '#library' })
  await expect(page.locator('#editor-page')).toHaveCount(0)
  await page.evaluate(() => { (window as unknown as { release(): void }).release() })
  expect(await snapshot(page)).toEqual(before)
})

for (const theme of ['dark', 'light']) {
  test(`quick picker sits by its trigger and stays within the viewport in ${theme}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    await setup(page, 'zh-CN', theme)
    const trigger = page.locator('#implant-config'), picker = menu(page)
    await trigger.click()
    await expect(picker.getByRole('textbox')).toBeFocused()
    const anchor = (await trigger.boundingBox())!, panel = (await picker.boundingBox())!
    expect(panel.y).toBeGreaterThanOrEqual(anchor.y + anchor.height)
    expect(panel.y - anchor.y - anchor.height).toBeLessThanOrEqual(12)
    expect(panel.x).toBeLessThan(anchor.x + anchor.width)
    expect(panel.x + panel.width).toBeGreaterThan(anchor.x)
    await page.setViewportSize({ width: 360, height: 420 })
    await expect.poll(() => picker.evaluate(node => {
      const { left, right, top, bottom } = node.getBoundingClientRect()
      return left >= 8 && right <= innerWidth - 8 && top >= 8 && bottom <= innerHeight - 8 && node.scrollWidth <= node.clientWidth
    })).toBe(true)
  })
}
