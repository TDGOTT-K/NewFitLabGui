import { expect, test, type Locator, type Page } from '@playwright/test'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { t } from '../../src/lib/i18n/keyed/messages'
import { PLAN_BENEFIT_FLOAT_KEY, type BenefitFloatPreferences } from '../../src/lib/loadouts/benefit-float'
import { renamePlan } from '../helpers/plan-name'

type Owner = 'fitting' | 'characters'
const plans = [{ id: 'first', name: 'First isolated plan', items: [] }, { id: 'second', name: 'Other saved plan', items: [] }]
// Synthetic GUI inputs only. Rejecting adapters establish no positive catalog,
// numerical, reference, probability, canonical Host or native acceptance.
async function prepare(page: Page, owner: Owner, theme = 'dark', locale: Language = 'en', withDraft = true) {
  await page.addInitScript(({ plans, theme, locale }) => {
    localStorage.setItem('fitlab-language', locale); localStorage.setItem('fitlab.theme', theme)
    localStorage.setItem('newfitlab.gui.loadouts.v1', JSON.stringify({ version: 1, revision: 7, plans }))
  }, { plans: withDraft ? plans : [], theme, locale })
  await page.route('https://images.evetech.net/**', route => route.abort())
  await page.goto('/#library')
  await installCatalog(page)
  await page.evaluate(async ({ owner, plans }) => {
    const storePath = '/src/lib/workbench/store.svelte.ts', draftPath = '/src/lib/loadouts/draft.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ storePath)
    const { loadoutDrafts } = await import(/* @vite-ignore */ draftPath)
    Object.assign(window, { benefitEvaluations: 0 })
    workbench.engineClient = { evaluateFit: async () => {
      (window as unknown as { benefitEvaluations: number }).benefitEvaluations++; throw Error('Synthetic unavailable')
    } }
    const other = loadoutDrafts[owner === 'fitting' ? 'characters' : 'fitting']
    other.plan = structuredClone(plans[1]); other.baseline = JSON.stringify(other.plan); other.baseRevision = 7
  }, { owner, plans })
  await expect.poll(() => page.evaluate(() => (window as unknown as { benefitEvaluations: number }).benefitEvaluations)).toBe(1)
  if (owner === 'fitting') await page.locator('.library-row').first().click()
  else await page.locator('header a[href="#characters"]').click()
  await reenter(page, owner)
  const root = page.locator(owner === 'fitting' ? '.loadout-dialog' : '#plans-panel')
  if (withDraft) await expect(root.locator('.plan-name-row h2')).toHaveText(plans[0].name)
  return { root, orb: root.locator('.plan-affix-orb'), panel: root.locator('.plan-affixes'), float: root.locator('.plan-affix-float') }
}
async function installCatalog(page: Page) {
  await page.evaluate(async () => {
    const storePath = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ storePath)
    workbench.catalogClient = { source: 'unavailable', search: async () => ({ source: 'unavailable', items: [] }),
      type: async () => ({ status: 'unavailable', reason: 'synthetic unavailable' }),
      charges: async () => ({ status: 'unavailable', reason: 'synthetic unavailable' }),
      rack: async () => ({ status: 'unavailable', reason: 'synthetic unavailable' }),
      requirements: async () => ({ status: 'unavailable', reason: 'synthetic unavailable' }),
      loadout: async () => ({ status: 'unavailable', reason: 'synthetic unavailable; no positive metadata' }) }
  })
}
async function state(page: Page) {
  return page.evaluate(async key => {
    const storePath = '/src/lib/workbench/store.svelte.ts', draftPath = '/src/lib/loadouts/draft.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ storePath)
    const { loadoutDrafts } = await import(/* @vite-ignore */ draftPath)
    const draft = (owner: Owner) => { const d = loadoutDrafts[owner]; return { plan: d.plan, baseline: d.baseline,
      revision: d.baseRevision, sourceVersion: d.sourceVersion, dirty: d.dirty, busy: d.busy, blocksUnload: d.blocksUnload } }
    const { [key]: preference, ...storage } = { ...localStorage }
    return JSON.parse(JSON.stringify({ fitting: draft('fitting'), characters: draft('characters'), input: workbench.input,
      past: workbench.past, future: workbench.future, storage, session: { ...sessionStorage },
      evaluations: (window as unknown as { benefitEvaluations: number }).benefitEvaluations }))
  }, PLAN_BENEFIT_FLOAT_KEY)
}

async function preferenceBytes(page: Page) {
  return page.evaluate(key => localStorage.getItem(key), PLAN_BENEFIT_FLOAT_KEY)
}

async function preferences(page: Page): Promise<BenefitFloatPreferences> {
  return JSON.parse((await preferenceBytes(page))!)
}
async function leave(page: Page, owner: Owner) {
  if (owner === 'fitting') await page.locator('.loadout-dialog > .dialog-heading button').click()
  else await page.locator('#skills-tab').click()
}
async function reenter(page: Page, owner: Owner) {
  if (owner === 'fitting') {
    await page.locator('#implant-config').click()
    await page.locator('#plan-picker .loadout-manage').click()
  }
  else await page.locator('#plans-tab').click()
}

for (const owner of ['fitting', 'characters'] as const) for (const theme of ['dark', 'light']) {
  test(`plan benefit entry ${owner}/${theme}: toggle, no-gesture Escape/focus and no model effects`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const { root, orb, panel } = await prepare(page, owner, theme), before = await state(page)
    const controlled = await orb.getAttribute('aria-controls')
    expect(controlled).toBe(await panel.getAttribute('id'))
    await expect(page.locator(`[id="${controlled}"]`)).toHaveCount(1)
    await expect(orb).toHaveAccessibleName(t('en', 'loadouts.expandBenefits'))
    await expect(orb).toHaveAttribute('aria-expanded', 'false'); await expect(panel).not.toBeVisible()
    await orb.click()
    await expect(orb).toHaveAccessibleName(t('en', 'loadouts.collapseBenefits'))
    await expect(orb).toHaveAttribute('aria-expanded', 'true'); await expect(panel).toBeVisible()
    await expect(panel).toHaveAccessibleName(t('en', 'loadouts.benefitsSummary'))
    await expect(panel.locator('[data-plan-affixes]')).toHaveText(t('en', 'loadouts.benefitsUnavailable'))
    await expect(panel.locator('.plan-affix-row')).toHaveCount(0)
    await expect(panel.locator('.plan-affix-resize')).toHaveCount(8)
    await expect(panel.getByRole('button', { name: t('en', 'loadouts.resetBenefitPanelSize') })).toBeVisible()
    await expect(panel.getByRole('button', { name: t('en', 'loadouts.resizeBenefitPanel') })).toBeVisible()
    await orb.click(); await expect(panel).not.toBeVisible()
    await orb.press('Enter'); await expect(panel).toBeVisible()
    await orb.press('Space'); await expect(panel).not.toBeVisible()
    await orb.press('Enter'); await panel.focus(); await panel.press('Escape')
    await expect(panel).not.toBeVisible(); await expect(orb).toBeFocused()
    await expect(orb).toHaveAttribute('aria-expanded', 'false'); await expect(root).toBeVisible()
    expect(await state(page)).toEqual(before)
  })
}

for (const owner of ['fitting', 'characters'] as const) {
  test(`plan benefit entry ${owner}: only the active draft is visible; hide retains committed preferences`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const { orb, panel, float } = await prepare(page, owner)
    const before = await state(page)
    await orb.click(); await expect(panel).toBeVisible()
    const saved = await preferenceBytes(page)
    const handle = await orb.elementHandle()
    await leave(page, owner)
    await expect(float).not.toBeVisible(); await expect(panel).not.toBeVisible()
    // A queued/programmatic click on a hidden owner cannot flip its view state.
    await handle!.evaluate(node => (node as HTMLButtonElement).click())
    await reenter(page, owner)
    await expect(panel).toBeVisible(); await expect(orb).toHaveAttribute('aria-expanded', 'true')
    expect(await preferenceBytes(page)).toBe(saved)
    expect(await state(page)).toEqual(before)
    await page.evaluate(async owner => { const path = '/src/lib/loadouts/draft.svelte.ts'; (await import(/* @vite-ignore */ path)).loadoutDrafts[owner].plan = null }, owner)
    await expect(float).not.toBeVisible(); await expect(panel).not.toBeVisible()
  })

  test(`plan benefit entry ${owner}: absent in an empty editor`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const { root, float, panel } = await prepare(page, owner, 'dark', 'en', false)
    await expect(root.getByRole('button', { name: t('en', 'loadouts.createPlan'), exact: true })).toBeVisible()
    await expect(float).not.toBeVisible()
    await expect(panel).not.toBeVisible()
  })

  test(`plan benefit entry ${owner}: dirty Cancel and foreground consent retain exact model and panel state`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const { root, orb, panel } = await prepare(page, owner)
    await renamePlan(root, 'en', 'Independent unsaved name')
    await expect(root.locator('.plan-name-row h2')).toHaveText('Independent unsaved name')
    await orb.click()
    const button = await orb.elementHandle(), content = await panel.elementHandle(), before = await state(page)
    await root.locator('.plan-library').getByRole('button', { name: t('en', 'loadouts.new'), exact: true }).click()
    const consent = page.locator('.plan-confirm[open]')
    await expect(consent).toBeVisible()
    await button!.evaluate(node => (node as HTMLButtonElement).click())
    await content!.evaluate(node => node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
    await expect(orb).toHaveAttribute('aria-expanded', 'true')
    await expect(consent).toBeVisible()
    await consent.getByRole('button', { name: t('en', 'workbenchTitle.cancel'), exact: true }).click()
    await expect(panel).toBeVisible(); expect(await state(page)).toEqual(before)
    // Busy is computation ownership, not a reason to trap a no-gesture view.
    await page.evaluate(async owner => { const path = '/src/lib/loadouts/draft.svelte.ts'; (await import(/* @vite-ignore */ path)).loadoutDrafts[owner].busy = true }, owner)
    const busy = await state(page)
    await panel.focus(); await panel.press('Escape'); await expect(orb).toBeFocused()
    await orb.click(); await expect(panel).toBeVisible()
    expect(await state(page)).toEqual(busy)
  })
}

test('plan benefit entry: separate owner controls/IDs share only committed preferences', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  const fitting = await prepare(page, 'fitting')
  await fitting.orb.click(); const fittingId = await fitting.orb.getAttribute('aria-controls')
  const pointer = await beginPointer(page, fitting.orb)
  await page.mouse.move(pointer.x - 40, pointer.y - 15)
  await page.mouse.up()
  await fitting.panel.locator('[data-edge="se"]').press('ArrowRight')
  const fittingPanelBox = await fitting.panel.boundingBox()
  await leave(page, 'fitting')
  await page.locator('header a[href="#characters"]').click(); await page.locator('#plans-tab').click()
  const other = page.locator('#plans-panel'), orb = other.locator('.plan-affix-orb'), panel = other.locator('.plan-affixes')
  await expect(orb).toBeVisible(); await expect(orb).toHaveAttribute('aria-expanded', 'true')
  await expect(orb).toHaveCSS('cursor', 'grab')
  expect(await orb.boundingBox()).toMatchObject({ x: (await preferences(page)).x, y: (await preferences(page)).y })
  expect(await panel.boundingBox()).toEqual(fittingPanelBox)
  expect(await orb.getAttribute('aria-controls')).not.toBe(fittingId)
  const before = await state(page)
  await panel.focus(); await panel.press('Escape')
  await expect(orb).toBeFocused(); await expect(orb).toHaveAttribute('aria-expanded', 'false')
  await expect(page.locator('.plan-affix-float:visible')).toHaveCount(1)
  expect(await state(page)).toEqual(before)
  await page.getByRole('link', { name: t('en', 'shell.library'), exact: true }).click()
  await reenter(page, 'fitting')
  await expect(fitting.orb).toHaveAttribute('aria-expanded', 'false')
})

async function beginPointer(page: Page, target: Locator) {
  const box = (await target.boundingBox())!
  const x = box.x + box.width / 2, y = box.y + box.height / 2
  await target.evaluate(node => {
    node.addEventListener('pointerdown', event => {
      (node as HTMLElement).dataset.testPointerId = String((event as PointerEvent).pointerId)
    }, { once: true })
  })
  await page.mouse.move(x, y)
  await page.mouse.down()
  const pointerId = Number(await target.getAttribute('data-test-pointer-id'))
  expect(pointerId).toBeGreaterThan(0)
  expect(await target.evaluate((node, id) => node.hasPointerCapture(id), pointerId)).toBe(true)
  return { x, y, pointerId }
}

for (const [owner, theme] of [['fitting', 'light'], ['characters', 'dark']] as const) {
  test(`plan benefit geometry ${owner}/${theme}: drag threshold, keyboard, resize, reset and draft isolation`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const { root, orb, panel } = await prepare(page, owner, theme)
    await renamePlan(root, 'en', 'Independent dirty geometry fixture')
    const before = await state(page), initial = (await orb.boundingBox())!

    let pointer = await beginPointer(page, orb)
    await page.mouse.move(pointer.x - 3, pointer.y + 4)
    expect(await orb.boundingBox()).toEqual(initial)
    await page.mouse.up()
    await expect(panel).toBeVisible()
    const opened = await preferenceBytes(page)

    pointer = await beginPointer(page, orb)
    await orb.dispatchEvent('pointerup', { pointerId: pointer.pointerId + 1 })
    await page.mouse.move(pointer.x - 180, pointer.y - 70)
    await expect(orb).toHaveCSS('cursor', 'grabbing')
    expect(await preferenceBytes(page)).toBe(opened)
    await page.mouse.up()
    const moved = { x: initial.x - 180, y: initial.y - 70 }
    expect(await orb.boundingBox()).toMatchObject(moved)
    expect(await preferences(page)).toMatchObject({ ...moved, expanded: true })
    await orb.press('Space')
    await expect(panel).not.toBeVisible()
    await orb.press('Enter')
    await expect(panel).toBeVisible()

    const reset = panel.getByRole('button', { name: t('en', 'loadouts.resetBenefitPanelSize') })
    const se = panel.getByRole('button', { name: t('en', 'loadouts.resizeBenefitPanel') })
    await orb.focus()
    await page.keyboard.press('Tab'); await expect(reset).toBeFocused()
    await page.keyboard.press('Tab'); await expect(se).toBeFocused()
    const natural = (await panel.boundingBox())!
    const northwest = panel.locator('[data-edge="nw"]')
    pointer = await beginPointer(page, northwest)
    await page.mouse.move(pointer.x - 35, pointer.y - 100)
    await page.mouse.up()
    const resized = (await panel.boundingBox())!
    expect(resized).toEqual({ x: natural.x - 35, y: natural.y - 100, width: natural.width + 35, height: natural.height + 100 })
    await se.press('ArrowRight')
    await se.press('ArrowDown')
    expect(await panel.boundingBox()).toMatchObject({ width: resized.width + 10, height: resized.height + 10 })
    expect(await preferences(page)).toMatchObject({
      ...moved, offsetX: resized.x - moved.x, offsetY: resized.y - moved.y,
      width: resized.width + 10, height: resized.height + 10,
    })
    await reset.press('Enter')
    expect(await panel.boundingBox()).toEqual(natural)
    expect(await preferences(page)).toEqual({ ...moved, expanded: true, width: 330, height: null, offsetX: null, offsetY: null })
    expect(await state(page)).toEqual(before)
  })
}

test('plan benefit geometry: Escape, pointer cancellation, lost capture, context menu, resize and hide restore snapshots', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  const { orb, panel, float } = await prepare(page, 'characters')
  await orb.click()
  const before = await state(page), saved = await preferenceBytes(page)
  const orbBox = await orb.boundingBox(), panelBox = await panel.boundingBox()
  const southeast = panel.locator('[data-edge="se"]')
  await page.evaluate(key => {
    const setItem = Storage.prototype.setItem
    Object.assign(window, { benefitPreferenceWrites: 0 })
    Storage.prototype.setItem = function (k, value) {
      if (k === key) (window as unknown as { benefitPreferenceWrites: number }).benefitPreferenceWrites++
      setItem.call(this, k, value)
    }
  }, PLAN_BENEFIT_FLOAT_KEY)

  let pointer = await beginPointer(page, orb)
  await page.mouse.move(pointer.x - 100, pointer.y - 60)
  // Viewport resize during orb drag keeps the gesture alive.
  await page.evaluate(() => window.addEventListener('resize', () => {
    document.documentElement.dataset.testResized = 'true'
  }, { once: true }))
  await page.setViewportSize({ width: 1441, height: 901 })
  await expect(page.locator('html')).toHaveAttribute('data-test-resized', 'true')
  await expect(float).toHaveClass(/dragging/)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(panel).toBeVisible()
  expect(await orb.boundingBox()).toEqual(orbBox)

  for (const cancellation of ['pointercancel', 'lostpointercapture', 'contextmenu', 'Escape', 'window resize', 'owner hide'] as const) {
    pointer = await beginPointer(page, southeast)
    await page.mouse.move(pointer.x + 90, pointer.y + 110)
    await expect(panel).toHaveClass(/resizing/)
    expect(await panel.boundingBox()).not.toEqual(panelBox)
    if (cancellation === 'Escape') await page.keyboard.press('Escape')
    else if (cancellation === 'window resize') {
      await page.setViewportSize({ width: 1440, height: 900 })
      await expect(panel).not.toHaveClass(/resizing/)
    }
    else if (cancellation === 'owner hide') await page.locator('#skills-tab').evaluate(node => (node as HTMLElement).click())
    else if (cancellation === 'lostpointercapture') {
      await southeast.evaluate((node, id) => node.releasePointerCapture(id), pointer.pointerId)
      // Chromium dispatches lostpointercapture when it next processes the pointer.
      await page.mouse.move(pointer.x + 91, pointer.y + 111)
    } else await southeast.dispatchEvent(cancellation, { pointerId: pointer.pointerId, button: 2, cancelable: true, bubbles: true })
    await page.mouse.up()
    if (cancellation === 'owner hide') {
      await expect(float).not.toBeVisible()
      await reenter(page, 'characters')
    }
    await expect(panel).toBeVisible()
    await expect(panel).not.toHaveClass(/resizing/)
    expect(await panel.boundingBox()).toEqual(panelBox)
    expect(await preferenceBytes(page)).toBe(saved)
  }
  pointer = await beginPointer(page, orb)
  await page.mouse.move(pointer.x - 100, pointer.y - 60)
  await page.locator('#skills-tab').evaluate(node => (node as HTMLElement).click())
  await page.mouse.up()
  await expect(float).not.toBeVisible()
  await reenter(page, 'characters')
  await expect(panel).toBeVisible()
  expect(await orb.boundingBox()).toEqual(orbBox)
  expect(await preferenceBytes(page)).toBe(saved)
  expect(await page.evaluate(() => (window as unknown as { benefitPreferenceWrites: number }).benefitPreferenceWrites)).toBe(0)
  expect(await state(page)).toEqual(before)
  await panel.press('Escape')
  await expect(panel).not.toBeVisible()
  await expect(orb).toBeFocused()
})

test('plan benefit geometry: shared geometry survives restart and clamps without writing', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  const { panel, orb } = await prepare(page, 'characters')
  await orb.click()
  const se = panel.locator('[data-edge="se"]')
  await se.press('ArrowRight'); await se.press('ArrowDown')
  const saved = await preferenceBytes(page), box = await panel.boundingBox(), orbBox = await orb.boundingBox()
  await page.reload()
  await installCatalog(page)
  await reenter(page, 'characters')
  await expect(panel).toBeVisible()
  expect(await panel.boundingBox()).toEqual(box)
  expect(await orb.boundingBox()).toEqual(orbBox)
  await page.setViewportSize({ width: 600, height: 500 })
  await expect.poll(() => orb.boundingBox()).toMatchObject({ x: 540, y: 440 })
  expect(await panel.evaluate(node => {
    const { left, top, right, bottom } = node.getBoundingClientRect()
    return left >= 8 && top >= 8 && right <= innerWidth - 8 && bottom <= innerHeight - 8
  })).toBe(true)
  expect(await preferenceBytes(page)).toBe(saved)
})

for (const raw of ['{invalid', '{"x":12,"y":"90","expanded":true,"width":280}', '{"x":100,"y":110,"expanded":1,"width":"280","height":"150","offsetX":25}']) {
  test(`plan benefit geometry: invalid preference fields stay isolated (${raw})`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    await page.addInitScript(({ key, raw }) => localStorage.setItem(key, raw), { key: PLAN_BENEFIT_FLOAT_KEY, raw })
    const { orb, panel } = await prepare(page, 'characters')
    const validOrigin = raw.includes('"x":100')
    expect(await orb.boundingBox()).toMatchObject(validOrigin ? { x: 100, y: 110 } : { x: 1364, y: 495 })
    await expect(panel).not.toBeVisible()
    expect(await preferenceBytes(page)).toBe(raw)
    await orb.press('Enter')
    await expect(panel).toBeVisible()
    expect(await preferences(page)).toMatchObject({ expanded: true, width: 330, height: null, offsetX: null, offsetY: null })
  })
}

test('plan benefit geometry: unavailable preference storage leaves the live controls usable', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  await page.addInitScript(key => {
    const getItem = Storage.prototype.getItem, setItem = Storage.prototype.setItem
    Storage.prototype.getItem = function (k) { if (k === key) throw new Error('synthetic read denial'); return getItem.call(this, k) }
    Storage.prototype.setItem = function (k, value) { if (k === key) throw new Error('synthetic write denial'); setItem.call(this, k, value) }
  }, PLAN_BENEFIT_FLOAT_KEY)
  const { orb, panel } = await prepare(page, 'fitting')
  const before = await state(page)
  await orb.click()
  await expect(panel).toBeVisible()
  await panel.locator('[data-edge="se"]').press('ArrowRight')
  await expect(panel).toHaveCSS('width', '340px')
  await panel.getByRole('button', { name: t('en', 'loadouts.resetBenefitPanelSize') }).click()
  await expect(panel).toHaveCSS('width', '330px')
  await panel.press('Escape')
  await expect(orb).toBeFocused()
  expect(await state(page)).toEqual(before)
})

for (const locale of Object.keys(languages) as Language[]) {
  test(`plan benefit entry localized labels ${locale}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const { orb, panel } = await prepare(page, 'characters', 'light', locale)
    await expect(orb).toHaveAccessibleName(t(locale, 'loadouts.expandBenefits'))
    await expect(orb.locator('span')).toHaveText(t(locale, 'loadouts.benefitsShort'))
    await orb.click()
    await expect(orb).toHaveAccessibleName(t(locale, 'loadouts.collapseBenefits'))
    await expect(panel).toHaveAccessibleName(t(locale, 'loadouts.benefitsSummary'))
    await expect(panel).toContainText(t(locale, 'loadouts.benefitsUnavailable'))
    await expect(panel.getByRole('button', { name: t(locale, 'loadouts.resetBenefitPanelSize') })).toBeVisible()
    await expect(panel.getByRole('button', { name: t(locale, 'loadouts.resizeBenefitPanel') })).toBeVisible()
    expect(await orb.locator('span').evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
  })
}

// Rules for the orb and panel extracted from the public old style.css
// (SHA256 7c040cb835146e5310e77f4368602f3273803e70bd7421fbf04bc9ea04e1e044,
// lines 2, 680 and 696–707). The isolated page needs no old server or assets.
const referenceCSS = `
  :root{--bg:#090e13;--panel:#111a22;--row:#15212b;--text:#d3e0e9;--line:#283844;--accent:#86cbd0}
  body.light{--bg:#dce4e8;--panel:#f1f5f6;--row:#e3ebee;--text:#203540;--line:#becdd3;--accent:#176d78}
  *{box-sizing:border-box}
  body{color:var(--text);font:13px/1.5 'Segoe UI','Microsoft YaHei',sans-serif}
  button{font:inherit}
  button:hover{background:var(--row);border-color:var(--accent)}
  .plan-affix-float{position:fixed;width:52px;height:52px;z-index:120}
  .plan-affix-orb{width:52px;height:52px;border-radius:50%;padding:6px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;border:1px solid color-mix(in srgb,var(--accent) 65%,var(--line));background:radial-gradient(circle at 30% 20%,color-mix(in srgb,var(--accent) 22%,var(--panel)),var(--bg));color:var(--accent);box-shadow:0 4px 18px #0006,inset 0 0 12px color-mix(in srgb,var(--accent) 8%,transparent);cursor:grab;touch-action:none}
  .plan-affix-orb svg{width:22px;height:20px;fill:none;stroke:currentColor;stroke-width:1.4}
  .plan-affix-orb span{font-size:10px;line-height:12px}
  .plan-affix-orb:hover,.plan-affix-orb[aria-expanded=true]{border-color:var(--accent);box-shadow:0 4px 22px #0007,0 0 14px color-mix(in srgb,var(--accent) 20%,transparent)}
  .plan-affix-orb:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
  .plan-affixes{position:fixed;display:flex;flex-direction:column;padding:12px 14px;border:1px solid var(--line);background:var(--panel);box-shadow:0 10px 30px #0007;border-radius:6px}
  .plan-affix-float-head{display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:13px;margin-bottom:7px}
  .plan-affix-float-head button{border:0;background:transparent;color:var(--muted);font-size:21px;padding:5px;border-radius:3px}
  .plan-affix-float-head button svg{display:block;width:17px;height:17px;fill:none;stroke:currentColor;stroke-width:1.4}
  .plan-affix-resize{position:absolute;touch-action:none;user-select:none}
  .plan-affix-resize.se{width:14px;height:14px;bottom:-4px;right:-4px;cursor:nwse-resize}
`
const properties = ['display', 'flex-direction', 'align-items', 'justify-content', 'gap', 'padding', 'border-top-width',
  'border-top-style', 'border-top-color', 'border-radius', 'background-image', 'background-color', 'color', 'box-shadow']
async function styles(node: Locator, names = properties) {
  return node.evaluate((element, names) => Object.fromEntries(names.map(name => [name, getComputedStyle(element).getPropertyValue(name)])), names)
}
for (const owner of ['fitting', 'characters'] as const) for (const theme of ['dark', 'light']) for (const viewport of [{ width: 1440, height: 900 }, { width: 640, height: 600 }]) {
  test(`plan benefit baseline styles ${owner}/${theme}/${viewport.width}`, async ({ page, context }, info) => {
    test.skip(info.project.name !== 'new')
    await page.setViewportSize(viewport); await page.emulateMedia({ reducedMotion: 'reduce' })
    const { orb, panel, root } = await prepare(page, owner, theme)
    const old = await context.newPage()
    try {
      await old.setViewportSize(viewport)
      await old.setContent(`<body class="${theme === 'light' ? 'light' : ''}"><div class="plan-affix-float">
        <button class="plan-affix-orb" aria-expanded="false"><svg viewBox="0 0 24 24"></svg><span>加成</span></button>
        <section class="plan-affixes"><div class="plan-affix-float-head">方案加成<button><svg></svg></button></div>
          <div class="plan-affix-resize se"></div></section></div></body>`)
      await old.addStyleTag({ content: referenceCSS })
      const oldOrb = old.locator('.plan-affix-orb'), oldPanel = old.locator('.plan-affixes')
      expect(await styles(orb)).toEqual(await styles(oldOrb))
      expect(await styles(orb, ['cursor', 'touch-action'])).toEqual(await styles(oldOrb, ['cursor', 'touch-action']))
      expect(await styles(orb.locator('svg'), ['width', 'height', 'fill', 'stroke', 'stroke-width']))
        .toEqual(await styles(oldOrb.locator('svg'), ['width', 'height', 'fill', 'stroke', 'stroke-width']))
      expect(await styles(orb.locator('span'), ['font-size', 'line-height']))
        .toEqual(await styles(oldOrb.locator('span'), ['font-size', 'line-height']))
      expect(await orb.boundingBox()).toMatchObject({ width: 52, height: 52 })
      await orb.hover()
      const hoveredOrb = await styles(orb)
      await oldOrb.hover()
      expect(hoveredOrb).toEqual(await styles(oldOrb))
      await orb.click()
      await oldOrb.evaluate(node => node.setAttribute('aria-expanded', 'true'))
      expect(await styles(orb)).toEqual(await styles(oldOrb))
      expect(await styles(panel)).toEqual(await styles(oldPanel))
      const reset = panel.locator('.plan-affix-float-head button'), oldReset = oldPanel.locator('button')
      const resetStyles = ['padding', 'border-top-width', 'border-radius', 'background-color']
      expect(await styles(reset, resetStyles)).toEqual(await styles(oldReset, resetStyles))
      expect(await styles(reset.locator('svg'), ['width', 'height', 'stroke-width']))
        .toEqual(await styles(oldReset.locator('svg'), ['width', 'height', 'stroke-width']))
      const handleStyles = ['width', 'height', 'bottom', 'right', 'cursor', 'touch-action']
      expect(await styles(panel.locator('.se'), handleStyles)).toEqual(await styles(oldPanel.locator('.se'), handleStyles))
      expect(await styles(panel.locator('.plan-affix-float-head'), ['display', 'align-items', 'justify-content', 'gap', 'font-size', 'margin-bottom']))
        .toEqual(await styles(oldPanel.locator('.plan-affix-float-head'), ['display', 'align-items', 'justify-content', 'gap', 'font-size', 'margin-bottom']))
      await panel.focus(); await panel.press('Escape')
      await expect(orb).toBeFocused(); await expect(root).toBeVisible(); await expect(panel).not.toBeVisible()
      await orb.click()
      expect(await panel.evaluate(node => {
        const r = node.getBoundingClientRect()
        return r.left >= 8 && r.right <= innerWidth - 8 && r.top >= 8 && r.bottom <= innerHeight - 8
      })).toBe(true)
      expect(await panel.locator('[data-plan-affixes]').evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
    } finally { await old.close() }
  })
}
