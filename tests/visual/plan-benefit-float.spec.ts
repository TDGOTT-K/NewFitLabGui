import { readFileSync } from 'node:fs'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { t } from '../../src/lib/i18n/keyed/messages'

type Owner = 'fitting' | 'characters'
const plans = [{ id: 'first', name: 'First isolated plan', items: [] }, { id: 'second', name: 'Other saved plan', items: [] }]
// Synthetic GUI inputs only. Rejecting adapters establish no positive catalog,
// numerical, reference, probability, canonical Host or native acceptance.
async function prepare(page: Page, owner: Owner, theme = 'dark', locale: Language = 'en', select = true) {
  await page.addInitScript(({ plans, theme, locale }) => {
    localStorage.setItem('fitlab-language', locale); localStorage.setItem('fitlab.theme', theme)
    localStorage.setItem('newfitlab.gui.loadouts.v1', JSON.stringify({ version: 1, revision: 7, plans }))
  }, { plans, theme, locale })
  await page.goto(owner === 'fitting' ? '/#library' : '/#characters')
  if (owner === 'fitting') await page.locator('.library-row').first().click()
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
  if (owner === 'fitting') await page.locator('#implant-config').click()
  else await page.locator('#plans-tab').click()
  const root = page.locator(owner === 'fitting' ? '.loadout-dialog' : '#plans-panel')
  if (select) await root.locator('.plan-list button').first().click()
  return { root, orb: root.locator('.plan-affix-orb'), panel: root.locator('.plan-affixes'), float: root.locator('.plan-affix-float') }
}
async function state(page: Page) {
  return page.evaluate(async () => {
    const storePath = '/src/lib/workbench/store.svelte.ts', draftPath = '/src/lib/loadouts/draft.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ storePath)
    const { loadoutDrafts } = await import(/* @vite-ignore */ draftPath)
    const draft = (owner: Owner) => { const d = loadoutDrafts[owner]; return { plan: d.plan, baseline: d.baseline,
      revision: d.baseRevision, dirty: d.dirty, busy: d.busy, blocksUnload: d.blocksUnload } }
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
  if (owner === 'fitting') await page.locator('#implant-config').click()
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
    const { root, orb, panel, float } = await prepare(page, owner, 'dark', 'en', false)
    await expect(float).not.toBeVisible()
    await root.locator('.plan-list button').first().click()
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

  test(`plan benefit entry ${owner}: dirty Cancel and foreground consent retain exact model and panel state`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const { root, orb, panel } = await prepare(page, owner)
    await root.getByRole('textbox', { name: t('en', 'loadouts.name'), exact: true }).fill('Independent unsaved name')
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

const publicRoot = process.env.OLD_UI_ROOT || 'D:/AI/GPT6/EVE-FitLab'
const oldScript = readFileSync(`${publicRoot}/plan-affix-float.js`, 'utf8')
const oldCSS = readFileSync(`${publicRoot}/style.css`, 'utf8')
const properties = ['display', 'flex-direction', 'align-items', 'justify-content', 'gap', 'padding', 'border-top-width',
  'border-top-style', 'border-top-color', 'border-radius', 'background-image', 'background-color', 'color', 'box-shadow']
async function styles(node: Locator, names = properties) {
  return node.evaluate((element, names) => Object.fromEntries(names.map(name => [name, getComputedStyle(element).getPropertyValue(name)])), names)
}
// Runs the ACTUAL public float module against an absent-preference storage stub,
// not the old P1-P3 float fixture stub. No old application, API or saves loaded.
async function publicFloat(page: Page, theme: string) {
  await page.setContent(`<body class="${theme === 'light' ? 'light' : ''}"></body>`)
  await page.addStyleTag({ content: oldCSS })
  await page.evaluate(() => { Object.defineProperty(window, 'localStorage', { value: { getItem: () => null, setItem: () => {} } }) })
  await page.addScriptTag({ content: oldScript.replace(/^export /, '') + '\ninstallAffixFloat(document.body).setVisible(true);' })
  // Old analysis may fail; use equivalent unavailable content, not fake values.
  await page.locator('[data-plan-affixes]').evaluate(node => { node.textContent = 'Unavailable synthetic analysis' })
}
for (const owner of ['fitting', 'characters'] as const) for (const theme of ['dark', 'light']) for (const viewport of [{ width: 1440, height: 900 }, { width: 640, height: 600 }]) {
  test(`plan benefit baseline styles ${owner}/${theme}/${viewport.width}: independent active public CSS/behavior`, async ({ page, context }, info) => {
    test.skip(info.project.name !== 'new')
    await page.setViewportSize(viewport); await page.emulateMedia({ reducedMotion: 'reduce' })
    const { orb, panel, root } = await prepare(page, owner, theme)
    const old = await context.newPage()
    try {
      await old.setViewportSize(viewport); await old.emulateMedia({ reducedMotion: 'reduce' }); await publicFloat(old, theme)
      const oldOrb = old.locator('.plan-affix-orb'), oldPanel = old.locator('.plan-affixes')
      // Gesture-specific cursor/touch-action/reset and content-dependent height
      // are deliberately not claimed in #257; the independent #258 owns those.
      expect(await styles(orb)).toEqual(await styles(oldOrb))
      expect(await styles(orb.locator('svg'), ['width', 'height', 'fill', 'stroke', 'stroke-width']))
        .toEqual(await styles(oldOrb.locator('svg'), ['width', 'height', 'fill', 'stroke', 'stroke-width']))
      expect(await styles(orb.locator('span'), ['font-size', 'line-height']))
        .toEqual(await styles(oldOrb.locator('span'), ['font-size', 'line-height']))
      expect(await orb.boundingBox()).toEqual(await oldOrb.boundingBox())
      await orb.hover(); await oldOrb.hover()
      expect(await styles(orb)).toEqual(await styles(oldOrb))
      await orb.click(); await oldOrb.click()
      expect(await styles(orb)).toEqual(await styles(oldOrb))
      expect(await styles(panel)).toEqual(await styles(oldPanel))
      expect(await styles(panel.locator('.plan-affix-float-head'), ['display', 'align-items', 'justify-content', 'gap', 'font-size', 'margin-bottom', 'flex-shrink']))
        .toEqual(await styles(oldPanel.locator('.plan-affix-float-head'), ['display', 'align-items', 'justify-content', 'gap', 'font-size', 'margin-bottom', 'flex-shrink']))
      const placement = ['left', 'top', 'width', 'max-height', 'position']
      expect(await styles(panel, placement)).toEqual(await styles(oldPanel, placement))
      // The legacy panel has no tab stop of its own; focusing the root section
      // programmatically exercises its exact delegated no-gesture Escape path.
      await oldPanel.evaluate(node => { node.tabIndex = -1 }); await oldPanel.focus(); await oldPanel.press('Escape')
      await panel.focus(); await panel.press('Escape')
      await expect(orb).toBeFocused(); await expect(root).toBeVisible(); await expect(panel).not.toBeVisible()
      await expect(oldOrb).toBeFocused(); await expect(oldPanel).not.toBeVisible()
      expect(await styles(orb, ['outline-color', 'outline-width', 'outline-style', 'outline-offset']))
        .toEqual(await styles(oldOrb, ['outline-color', 'outline-width', 'outline-style', 'outline-offset']))
      await orb.click()
      expect(await panel.evaluate(node => { const r = node.getBoundingClientRect(); return r.left >= 8 && r.right <= innerWidth - 8 && r.top >= 8 && r.bottom <= innerHeight - 8 && node.scrollWidth <= node.clientWidth })).toBe(true)
    } finally { await old.close() }
  })
}
