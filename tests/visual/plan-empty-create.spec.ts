import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { t } from '../../src/lib/i18n/keyed/messages'

type Surface = 'characters' | 'fitting'
type Problem = 'corrupt' | 'unavailable' | 'write-failed'
type Effects = { writes: number; catalog: number; evaluations: number }
const key = 'newfitlab.gui.loadouts.v1'
const saved = { id: 'saved-empty-create-fixture', name: 'Opaque <b>{count} $&</b>', items: [] }

// Isolated synthetic local library and negative-only bridge, not live Host,
// native lifecycle, successful metadata/admission, or calculation evidence.
async function prepare(page: Page, surface: Surface, locale: Language, theme: string,
  options: { saved?: boolean; problem?: Problem; capability?: boolean } = {}) {
  const capability = options.capability !== false
  const raw = options.problem === 'corrupt' ? '{synthetic invalid library'
    : JSON.stringify({ version: 1, revision: 4, plans: options.saved ? [saved] : [] })
  await page.addInitScript(({ key, raw, locale, theme, problem }) => {
    localStorage.setItem(key, raw)
    localStorage.setItem('fitlab-language', locale)
    localStorage.setItem('fitlab.theme', theme)
    const effects = { writes: 0, catalog: 0, evaluations: 0 }
    const originalGet = Storage.prototype.getItem, originalSet = Storage.prototype.setItem
    Object.assign(window, { emptyCreateEffects: effects, emptyCreateRaw: () => originalGet.call(localStorage, key) })
    Storage.prototype.getItem = function (name) {
      if (this === localStorage && name === key && problem === 'unavailable') throw new Error('synthetic unavailable')
      return originalGet.call(this, name)
    }
    Storage.prototype.setItem = function (name, value) {
      if (this === localStorage && name === key) {
        effects.writes++
        if (problem === 'write-failed') throw new Error('synthetic quota failure')
      }
      originalSet.call(this, name, value)
    }
  }, { key, raw, locale, theme, problem: options.problem })
  await page.goto('/#library')
  await page.locator('.library-row').first().click()
  await page.evaluate(async capability => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const effects = (window as unknown as { emptyCreateEffects: Effects }).emptyCreateEffects
    const unavailable = async () => { effects.catalog++; return { status: 'unavailable' as const, reason: 'synthetic-unavailable' } }
    workbench.catalogClient = {
      source: 'unavailable', search: async () => {
        effects.catalog++; return { source: 'unavailable', items: [], unavailable: 'synthetic-unavailable' }
      },
      type: unavailable, rack: unavailable, requirements: unavailable, charges: unavailable,
      ...(capability ? { loadout: unavailable } : {}),
    }
    workbench.engineClient = { evaluateFit: async () => { effects.evaluations++; throw new Error('synthetic-unavailable') } }
  }, capability)
  if (surface === 'characters') {
    await page.locator('header a[href="#characters"]').click()
    await page.locator('#plans-tab').click()
  } else await page.locator('#implant-config').click()
  const root = page.locator(surface === 'characters'
    ? '#plans-panel .connected-plans .loadout-plans' : '.loadout-dialog .loadout-plans')
  if (capability) {
    await expect(root).toBeVisible()
    await expect(root.locator('.plan-browser [role="alert"]')).toBeVisible()
  }
  if (surface === 'fitting') await expect(page.locator('#tree')).toHaveAttribute('aria-busy', 'false')
  expect(await page.locator('html').evaluate(node => node.classList.contains('light'))).toBe(theme === 'light')
  return root
}

async function snapshot(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const state = window as unknown as { emptyCreateEffects: Effects; emptyCreateRaw(): string | null }
    return { raw: state.emptyCreateRaw(), input: JSON.stringify(workbench.input),
      past: workbench.past.length, future: workbench.future.length, effects: { ...state.emptyCreateEffects } }
  })
}

async function draft(page: Page, surface: Surface) {
  return page.evaluate(async surface => {
    const path = '/src/lib/loadouts/draft.svelte.ts'
    const editor = (await import(/* @vite-ignore */ path)).loadoutDrafts[surface]
    return { plan: editor.plan ? JSON.parse(JSON.stringify(editor.plan)) : null,
      baseline: editor.baseline, revision: editor.baseRevision, dirty: editor.dirty }
  }, surface)
}

for (const locale of Object.keys(languages) as Language[]) for (const theme of ['dark', 'light']) {
  for (const surface of ['characters', 'fitting'] as const) test(`empty create keyboard/focus/Cancel ${surface}/${locale}/${theme}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const root = await prepare(page, surface, locale, theme)
    const create = root.getByRole('button', { name: t(locale, 'loadouts.createPlan'), exact: true })
    const libraryNew = root.getByRole('button', { name: t(locale, 'loadouts.new'), exact: true })
    await expect(create).toBeVisible(); await expect(libraryNew).toBeVisible()
    await expect(root.locator('.boundary')).toHaveText(t(locale, 'loadouts.basicBoundary'))
    expect((await draft(page, surface)).plan).toBeNull()
    const before = await snapshot(page)
    for (const viewport of [{ width: 1440, height: 900 }, { width: 1000, height: 720 }, { width: 420, height: 700 }]) {
      await page.setViewportSize(viewport)
      expect(await create.evaluate(node => {
        const style = getComputedStyle(node), box = node.getBoundingClientRect()
        const plus = node.querySelector<HTMLElement>('.plan-create-plus')!, label = node.querySelector<HTMLElement>('.plan-create-label')!
        return { display: style.display, minHeight: style.minHeight, padding: style.padding, gap: style.gap,
          borderStyle: style.borderTopStyle, radius: style.borderRadius, font: style.fontSize,
          heightUsable: box.height >= 132, overflow: node.scrollWidth > node.clientWidth + 1,
          plusVisible: plus.getBoundingClientRect().width === 60,
          labelContained: label.getBoundingClientRect().right <= box.right && label.getBoundingClientRect().left >= box.left }
      })).toEqual({ display: 'flex', minHeight: '132px', padding: '28px 24px', gap: '22px', borderStyle: 'dashed',
        radius: '5px', font: '17px', heightUsable: true, overflow: false, plusVisible: true, labelContained: true })
    }
    await create.focus(); await expect(create).toBeFocused()
    await create.press(theme === 'dark' ? 'Enter' : 'Space')
    const name = root.getByRole('textbox', { name: t(locale, 'loadouts.name'), exact: true })
    await expect(name).toBeFocused(); await expect(name).toHaveValue(t(locale, 'loadouts.new'))
    await expect(create).toHaveCount(0)
    const created = await draft(page, surface)
    expect(created).toMatchObject({ plan: { name: t(locale, 'loadouts.new'), items: [] }, baseline: '', revision: 4, dirty: true })
    expect(created.plan.id).toEqual(expect.any(String))
    expect(await snapshot(page)).toEqual(before)
    await name.fill('Unsaved <b>{name} $&</b>')
    await libraryNew.press('Enter')
    const confirmation = page.locator('.plan-confirm[open]')
    await expect(confirmation).toBeVisible()
    await confirmation.getByRole('button', { name: t(locale, 'workbenchTitle.cancel'), exact: true }).click()
    await expect(libraryNew).toBeFocused()
    expect((await draft(page, surface)).plan).toEqual({ ...created.plan, name: 'Unsaved <b>{name} $&</b>' })
    expect(await snapshot(page)).toEqual(before)
  })
}

for (const theme of ['dark', 'light']) for (const surface of ['characters', 'fitting'] as const) {
  test(`empty create absent for saved selection and retained draft ${surface}/${theme}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const root = await prepare(page, surface, 'en', theme, { saved: true })
    const before = await snapshot(page)
    await expect(root.locator('.plan-create-slot')).toBeVisible() // No default-selection child bundled.
    await root.locator('.plan-list button').click()
    await expect(root.locator('.plan-create-slot')).toHaveCount(0)
    expect((await draft(page, surface)).plan).toEqual(saved)
    expect((await draft(page, surface)).dirty).toBe(false)
    await root.getByRole('button', { name: t('en', 'loadouts.new'), exact: true }).click()
    const name = root.getByRole('textbox', { name: t('en', 'loadouts.name'), exact: true })
    await name.fill('Retained unsaved empty-create fixture')
    const retained = await draft(page, surface)
    if (surface === 'characters') {
      await page.locator('#skills-tab').click(); await page.locator('#plans-tab').click()
    } else {
      await page.keyboard.press('Escape'); await page.locator('#implant-config').click()
    }
    await expect(root.locator('.plan-create-slot')).toHaveCount(0)
    await expect(name).toHaveValue('Retained unsaved empty-create fixture')
    expect(await draft(page, surface)).toEqual(retained)
    // Re-entering an active editor may repeat its existing catalog search;
    // that lifecycle is not a create/save/evaluation side effect.
    expect(await snapshot(page)).toEqual({ ...before,
      effects: { ...before.effects, catalog: expect.any(Number) } })
  })

  test(`empty create busy gate ${surface}/${theme}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const root = await prepare(page, surface, 'en', theme), before = await snapshot(page)
    await page.evaluate(async surface => {
      const path = '/src/lib/loadouts/draft.svelte.ts'; (await import(/* @vite-ignore */ path)).loadoutDrafts[surface].busy = true
    }, surface)
    const create = root.locator('.plan-create-slot')
    await expect(create).toBeDisabled()
    await expect(root.getByRole('button', { name: t('en', 'loadouts.new'), exact: true })).toBeDisabled()
    await create.evaluate(node => (node as HTMLButtonElement).click())
    expect((await draft(page, surface)).plan).toBeNull()
    expect(await snapshot(page)).toEqual(before)
  })

  for (const problem of ['corrupt', 'unavailable', 'write-failed'] as const) test(`empty create retained ${problem} guard ${surface}/${theme}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const root = await prepare(page, surface, 'en', theme, { problem }), before = await snapshot(page)
    await root.getByRole('button', { name: t('en', 'loadouts.createPlan'), exact: true }).click()
    const name = root.getByRole('textbox', { name: t('en', 'loadouts.name'), exact: true })
    await expect(name).toBeFocused()
    expect(await snapshot(page)).toEqual(before)
    const save = root.getByRole('button', { name: t('en', 'characters.save'), exact: true })
    if (problem === 'write-failed') {
      await save.click()
      await expect(root.locator('.plan-editor [role="status"]')).toHaveText(t('en', 'loadouts.storageFailed'))
      expect((await snapshot(page)).raw).toBe(before.raw)
      expect((await snapshot(page)).effects.writes).toBe(1)
    } else {
      await expect(save).toBeDisabled()
      await expect(root.locator('.plan-library [role="alert"]')).toHaveText(t('en', problem === 'corrupt'
        ? 'loadouts.libraryCorrupt' : 'loadouts.libraryUnavailable'))
    }
    expect((await draft(page, surface)).dirty).toBe(true)
    await expect(name).toHaveValue(t('en', 'loadouts.new'))
    await expect(root.locator('.boundary')).toHaveText(t('en', 'loadouts.basicBoundary'))
  })

  test(`empty create capability boundary ${surface}/${theme}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const root = await prepare(page, surface, 'en', theme, { capability: false })
    await expect(root.locator('.plan-create-slot')).not.toBeVisible()
    if (surface === 'characters') await expect(page.locator('#plans-panel .plan-workspace')).toContainText(t('en', 'characters.plansUnavailable'))
    else await expect(page.locator('.title-unavailable-dialog')).toBeVisible()
    expect((await draft(page, surface)).plan).toBeNull()
  })

  test(`empty create reduced-motion keyboard focus ${surface}/${theme}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const root = await prepare(page, surface, 'en', theme), create = root.locator('.plan-create-slot')
    await create.focus(); await page.keyboard.press('ArrowRight')
    await expect(create).toBeFocused()
    expect(await create.evaluate(node => ({ transition: getComputedStyle(node).transitionDuration,
      plusTransition: getComputedStyle(node.querySelector('.plan-create-plus')!).transitionDuration,
      transform: getComputedStyle(node.querySelector('.plan-create-plus')!).transform })))
      .toEqual({ transition: '0s', plusTransition: '0s', transform: 'none' })
  })
}

for (const theme of ['dark', 'light']) test(`empty create frozen-public CSS default/hover/focus ${theme}`, async ({ page, context }, info) => {
  test.skip(info.project.name !== 'new')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const sourceBytes = readFileSync('D:/AI/GPT6/EVE-FitLab/loadout-manager.js')
  expect(createHash('sha256').update(sourceBytes).digest('hex')).toBe('f5c6f7dd32238bf6b475402fc299c3490873e80bc53bd881c35fd01eacbc81e2')
  const source = sourceBytes.toString('utf8')
  const markup = source.match(/\.innerHTML='(<button type="button" class="plan-create-slot">[^']+)';/u)?.[1]
  expect(markup).toBeTruthy()
  const css = readFileSync('D:/AI/GPT6/EVE-FitLab/style.css', 'utf8')
  const root = await prepare(page, 'fitting', 'zh-CN', theme), create = root.locator('.plan-create-slot')
  const width = (await create.boundingBox())!.width
  const measure = (node: Element) => {
    const style = getComputedStyle(node), plus = getComputedStyle(node.querySelector('.plan-create-plus')!)
    return { width: node.getBoundingClientRect().width, height: node.getBoundingClientRect().height,
      minHeight: style.minHeight, padding: style.padding, gap: style.gap, border: style.border, radius: style.borderRadius,
      background: style.backgroundImage, color: style.color, font: style.font, spacing: style.letterSpacing,
      shadow: style.boxShadow, align: style.alignItems, justify: style.justifyContent,
      plus: { width: plus.width, height: plus.height, font: plus.fontSize, weight: plus.fontWeight,
        lineHeight: plus.lineHeight, opacity: plus.opacity, transform: plus.transform, color: plus.color } }
  }
  const old = await context.newPage()
  try {
    // Exact public static button + CSS only; no old manager, newPlan, private
    // storage, resize or Host handlers execute. Equal width is measured from the
    // current production button, not an old absolute fixture/golden dimension.
    await old.route('**/*', route => route.abort())
    await old.emulateMedia({ reducedMotion: 'no-preference' })
    await old.setContent(`<div class="plan-content">${markup}</div>`)
    await old.evaluate(({ css, width, theme }) => {
      const style = document.createElement('style'); style.textContent = css; document.head.append(style)
      document.body.classList.toggle('light', theme === 'light')
      document.querySelector<HTMLElement>('.plan-create-slot')!.style.width = `${width}px`
    }, { css, width, theme })
    const frozen = old.locator('.plan-create-slot')
    await page.mouse.move(0, 0); await old.mouse.move(0, 300)
    expect(await create.evaluate(measure)).toEqual(await frozen.evaluate(measure))
    for (const gesture of ['hover', 'focus']) {
      if (gesture === 'hover') { await create.hover(); await frozen.hover() }
      else {
        await page.mouse.move(0, 0); await old.mouse.move(0, 300)
        await create.focus(); await page.keyboard.press('ArrowRight')
        await frozen.focus(); await old.keyboard.press('ArrowRight')
      }
      await expect.poll(() => create.locator('.plan-create-plus').evaluate(node => getComputedStyle(node).opacity)).toBe('1')
      await expect.poll(() => frozen.locator('.plan-create-plus').evaluate(node => getComputedStyle(node).opacity)).toBe('1')
      expect(await create.evaluate(measure)).toEqual(await frozen.evaluate(measure))
    }
  } finally { await old.close() }
})
