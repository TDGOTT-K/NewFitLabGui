import { expect, test, type Locator, type Page } from '@playwright/test'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { t } from '../../src/lib/i18n/keyed/messages'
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
  await page.evaluate(async ({ owner, plans }) => {
    const storePath = '/src/lib/workbench/store.svelte.ts', draftPath = '/src/lib/loadouts/draft.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ storePath)
    const { loadoutDrafts } = await import(/* @vite-ignore */ draftPath)
    workbench.catalogClient = { source: 'unavailable', search: async () => ({ source: 'unavailable', items: [] }),
      type: async () => ({ status: 'unavailable', reason: 'synthetic unavailable' }),
      charges: async () => ({ status: 'unavailable', reason: 'synthetic unavailable' }),
      rack: async () => ({ status: 'unavailable', reason: 'synthetic unavailable' }),
      requirements: async () => ({ status: 'unavailable', reason: 'synthetic unavailable' }),
      loadout: async () => ({ status: 'unavailable', reason: 'synthetic unavailable; no positive metadata' }) }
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
async function state(page: Page) {
  return page.evaluate(async () => {
    const storePath = '/src/lib/workbench/store.svelte.ts', draftPath = '/src/lib/loadouts/draft.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ storePath)
    const { loadoutDrafts } = await import(/* @vite-ignore */ draftPath)
    const draft = (owner: Owner) => { const d = loadoutDrafts[owner]; return { plan: d.plan, baseline: d.baseline,
      revision: d.baseRevision, sourceVersion: d.sourceVersion, dirty: d.dirty, busy: d.busy, blocksUnload: d.blocksUnload } }
    return JSON.parse(JSON.stringify({ fitting: draft('fitting'), characters: draft('characters'), input: workbench.input,
      past: workbench.past, future: workbench.future, storage: { ...localStorage }, session: { ...sessionStorage },
      evaluations: (window as unknown as { benefitEvaluations: number }).benefitEvaluations }))
  })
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
    await expect(panel.locator('button,.plan-affix-row,.plan-affix-resize')).toHaveCount(0)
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
  test(`plan benefit entry ${owner}: only the active draft is visible; hide retains local view state`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const { orb, panel, float } = await prepare(page, owner)
    const before = await state(page)
    await orb.click(); await expect(panel).toBeVisible()
    const handle = await orb.elementHandle()
    await leave(page, owner)
    await expect(float).not.toBeVisible(); await expect(panel).not.toBeVisible()
    // A queued/programmatic click on a hidden owner cannot flip its view state.
    await handle!.evaluate(node => (node as HTMLButtonElement).click())
    await reenter(page, owner)
    await expect(panel).toBeVisible(); await expect(orb).toHaveAttribute('aria-expanded', 'true')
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

test('plan benefit entry: separate owner controls/IDs and expansion never migrate between workspaces', async ({ page }, info) => {
  test.skip(info.project.name !== 'new')
  const fitting = await prepare(page, 'fitting')
  await fitting.orb.click(); const fittingId = await fitting.orb.getAttribute('aria-controls')
  await leave(page, 'fitting')
  await page.locator('header a[href="#characters"]').click(); await page.locator('#plans-tab').click()
  const other = page.locator('#plans-panel'), orb = other.locator('.plan-affix-orb'), panel = other.locator('.plan-affixes')
  await expect(orb).toBeVisible(); await expect(orb).toHaveAttribute('aria-expanded', 'false')
  expect(await orb.getAttribute('aria-controls')).not.toBe(fittingId)
  const before = await state(page)
  await orb.click(); await panel.focus(); await panel.press('Escape')
  await expect(orb).toBeFocused(); await expect(orb).toHaveAttribute('aria-expanded', 'false')
  await expect(page.locator('.plan-affix-float:visible')).toHaveCount(1)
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
  .plan-affix-orb{width:52px;height:52px;border-radius:50%;padding:6px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;border:1px solid color-mix(in srgb,var(--accent) 65%,var(--line));background:radial-gradient(circle at 30% 20%,color-mix(in srgb,var(--accent) 22%,var(--panel)),var(--bg));color:var(--accent);box-shadow:0 4px 18px #0006,inset 0 0 12px color-mix(in srgb,var(--accent) 8%,transparent)}
  .plan-affix-orb svg{width:22px;height:20px;fill:none;stroke:currentColor;stroke-width:1.4}
  .plan-affix-orb span{font-size:10px;line-height:12px}
  .plan-affix-orb:hover,.plan-affix-orb[aria-expanded=true]{border-color:var(--accent);box-shadow:0 4px 22px #0007,0 0 14px color-mix(in srgb,var(--accent) 20%,transparent)}
  .plan-affix-orb:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
  .plan-affixes{position:fixed;display:flex;flex-direction:column;padding:12px 14px;border:1px solid var(--line);background:var(--panel);box-shadow:0 10px 30px #0007;border-radius:6px}
  .plan-affix-float-head{display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:13px;margin-bottom:7px}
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
        <section class="plan-affixes"><div class="plan-affix-float-head">方案加成</div></section></div></body>`)
      await old.addStyleTag({ content: referenceCSS })
      const oldOrb = old.locator('.plan-affix-orb'), oldPanel = old.locator('.plan-affixes')
      // Gesture-specific cursor/touch-action/reset and content-dependent height
      // are deliberately not claimed in #257; the independent #258 owns those.
      expect(await styles(orb)).toEqual(await styles(oldOrb))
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
      expect(await styles(panel.locator('.plan-affix-float-head'), ['display', 'align-items', 'justify-content', 'gap', 'font-size', 'margin-bottom']))
        .toEqual(await styles(oldPanel.locator('.plan-affix-float-head'), ['display', 'align-items', 'justify-content', 'gap', 'font-size', 'margin-bottom']))
      await panel.focus(); await panel.press('Escape')
      await expect(orb).toBeFocused(); await expect(root).toBeVisible(); await expect(panel).not.toBeVisible()
      await orb.click()
      expect(await panel.evaluate(node => { const r = node.getBoundingClientRect(); return r.left >= 8 && r.right <= innerWidth - 8 && r.top >= 8 && r.bottom <= innerHeight - 8 && node.scrollWidth <= node.clientWidth })).toBe(true)
    } finally { await old.close() }
  })
}
