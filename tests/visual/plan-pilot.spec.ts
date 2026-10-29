import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { t } from '../../src/lib/i18n/keyed/messages'
import { NO_SKILLS_NAME } from '../../src/lib/characters/model'

type Owner = 'fitting' | 'characters'
const savedPilot = { name: 'Saved calculation snapshot', profile: { defaultLevel: 0, levels: { 3300: 2 } } }
const alpha = { id: 'alpha', name: 'Alpha <b>{count} $&</b>', folder: '', profile: { defaultLevel: 5, levels: { 3300: 3, 3301: 0 } } }
const beta = { id: 'beta', name: 'Beta', folder: '', profile: { defaultLevel: 0, levels: { 3300: 4 } } }
// All profiles are synthetic GUI inputs. Neither this fixture nor its rejecting
// engine adapter establishes actual metadata, prerequisites, SP or admission.
async function prepare(page: Page, owner: Owner, theme = 'dark') {
  await page.addInitScript(({ savedPilot, alpha, beta, theme }) => {
    localStorage.setItem('fitlab-language', 'en'); localStorage.setItem('fitlab.theme', theme)
    if (localStorage.getItem('newfitlab.gui.loadouts.v1') === null) localStorage.setItem('newfitlab.gui.loadouts.v1', JSON.stringify({ version: 1, revision: 1,
      plans: [{ id: 'saved-plan', name: 'Saved plan', items: [], pilot: savedPilot }] }))
    if (localStorage.getItem('newfitlab.gui.characters.v1') === null) localStorage.setItem('newfitlab.gui.characters.v1', JSON.stringify({ folders: [], characters: [alpha, beta] }))
  }, { savedPilot, alpha, beta, theme })
  await page.goto(owner === 'characters' ? '/#characters' : '/#library')
  if (owner === 'fitting') await page.locator('.library-row').first().click()
  await installClient(page, owner)
  if (owner === 'fitting') await page.locator('#implant-config').click()
  else await page.locator('#plans-tab').click()
  const root = page.locator(owner === 'fitting' ? '.loadout-dialog' : '#plans-panel')
  await root.locator('.plan-list button').click()
  return { root, editor: root.locator('.plan-editor'), select: root.getByRole('combobox', { name: t('en', 'loadouts.calculationPilot'), exact: true }) }
}
async function installClient(page: Page, owner?: Owner) {
  await page.evaluate(async owner => {
    const storePath = '/src/lib/workbench/store.svelte.ts', draftPath = '/src/lib/loadouts/draft.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ storePath)
    const { loadoutDrafts } = await import(/* @vite-ignore */ draftPath)
    workbench.catalogClient = { source: 'unavailable', search: async () => ({ source: 'unavailable', items: [] }),
      type: async () => ({ status: 'unavailable', reason: 'synthetic' }),
      charges: async () => ({ status: 'unavailable', reason: 'synthetic' }),
      rack: async () => ({ status: 'unavailable', reason: 'synthetic' }), requirements: async () => ({ status: 'unavailable', reason: 'synthetic' }),
      loadout: async () => ({ status: 'unavailable', reason: 'synthetic; no positive metadata' }) }
    Object.assign(window, { pilotEvaluations: 0 })
    workbench.engineClient = { evaluateFit: async () => { (window as unknown as { pilotEvaluations: number }).pilotEvaluations++; throw Error('Synthetic unavailable') } }
    if (owner) {
      const other = loadoutDrafts[owner === 'fitting' ? 'characters' : 'fitting']
      other.plan = { id: 'other-owner', name: 'Other owner', items: [], pilot: { name: 'Other snapshot', profile: { defaultLevel: 0, levels: { 3300: 1 } } } }
      other.baseline = JSON.stringify(other.plan)
    }
  }, owner)
}
async function state(page: Page, owner: Owner) {
  return page.evaluate(async owner => {
    const storePath = '/src/lib/workbench/store.svelte.ts', draftPath = '/src/lib/loadouts/draft.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ storePath)
    const { loadoutDrafts } = await import(/* @vite-ignore */ draftPath)
    const editor = loadoutDrafts[owner], other = loadoutDrafts[owner === 'fitting' ? 'characters' : 'fitting']
    return JSON.parse(JSON.stringify({ plan: editor.plan, dirty: editor.dirty, baseline: editor.baseline, revision: editor.baseRevision,
      other: { plan: other.plan, baseline: other.baseline, revision: other.baseRevision }, fit: workbench.snapshot(), past: workbench.past, future: workbench.future,
      library: localStorage.getItem('newfitlab.gui.loadouts.v1'), evaluations: (window as unknown as { pilotEvaluations: number }).pilotEvaluations }))
  }, owner)
}

for (const owner of ['fitting', 'characters'] as const) for (const theme of ['dark', 'light']) {
  test(`plan calculation snapshot ${owner}/${theme}: independent input, roster replacement, untrained and cancel`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const { root, editor, select } = await prepare(page, owner, theme), before = await state(page, owner)
    await expect(select.locator('option:checked')).toHaveText(t('en', 'loadouts.retainedPilot', { name: savedPilot.name }))
    await select.focus(); await expect(select).toBeFocused()
    await select.selectOption('roster:alpha')
    const chosen = await state(page, owner)
    expect(chosen.plan.pilot).toEqual({ name: alpha.name, profile: alpha.profile }); expect(chosen.dirty).toBe(true)
    for (const key of ['library', 'fit', 'past', 'future', 'other', 'evaluations', 'baseline', 'revision']) expect(chosen[key]).toEqual(before[key])
    // Replace roster objects and name/level in storage. Subsequent ordinary input
    // and focus refresh must not follow that shared roster into this snapshot.
    await page.evaluate(() => {
      const key = 'newfitlab.gui.characters.v1', roster = JSON.parse(localStorage.getItem(key)!)
      roster.characters[0].name = 'Renamed Alpha'; roster.characters[0].profile.levels[3300] = 4
      roster.characters = [...roster.characters]; localStorage.setItem(key, JSON.stringify(roster))
    })
    await editor.getByRole('textbox', { name: t('en', 'loadouts.name'), exact: true }).fill('Independent edit')
    await select.focus()
    await expect(select.locator('option:checked')).toHaveText(t('en', 'loadouts.retainedPilot', { name: alpha.name }))
    expect((await state(page, owner)).plan.pilot).toEqual(chosen.plan.pilot)
    await select.selectOption('untrained')
    expect((await state(page, owner)).plan.pilot).toEqual({ name: NO_SKILLS_NAME, profile: { defaultLevel: 0, levels: {} } })
    const control = await select.elementHandle()
    await root.locator('.plan-list button').click()
    const confirmation = page.locator('.plan-confirm[open]')
    await expect(confirmation).toBeVisible()
    // A programmatic change behind the consent dialog cannot bypass its owner.
    await control!.evaluate(node => { (node as HTMLSelectElement).value = 'roster:beta'; node.dispatchEvent(new Event('change', { bubbles: true })) })
    await confirmation.getByRole('button', { name: t('en', 'workbenchTitle.cancel'), exact: true }).click()
    expect((await state(page, owner)).plan.pilot.profile).toEqual({ defaultLevel: 0, levels: {} })
    await editor.getByRole('button', { name: t('en', 'loadouts.moreActions'), exact: true }).click()
    await root.getByRole('menuitem', { name: t('en', 'loadouts.restoreSaved'), exact: true }).click()
    await confirmation.getByRole('button', { name: t('en', 'characters.confirm'), exact: true }).click()
    expect((await state(page, owner)).plan.pilot).toEqual(savedPilot)
    const restored = await state(page, owner)
    expect(restored.dirty).toBe(false)
    for (const key of ['library', 'fit', 'past', 'future', 'other', 'evaluations']) expect(restored[key]).toEqual(before[key])
  })

  test(`plan calculation snapshot ${owner}/${theme}: explicit Save, route retention and document readback`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const { editor, select } = await prepare(page, owner, theme)
    await select.selectOption('roster:beta')
    await editor.getByRole('button', { name: t('en', 'characters.save'), exact: true }).click()
    const saved = await state(page, owner)
    expect(saved.dirty).toBe(false)
    expect(JSON.parse(saved.library).plans[0].pilot).toEqual({ name: beta.name, profile: beta.profile })
    // Saving the new field does not change the editor's unsaved/route lifetime
    // contract. Reload restores only the explicitly saved library record.
    await select.selectOption('roster:alpha')
    await page.evaluate(() => { location.hash = '#about' })
    await page.evaluate(() => { location.hash = '#characters' })
    await page.locator('#plans-tab').click()
    expect((await state(page, owner)).plan.pilot).toEqual({ name: alpha.name, profile: alpha.profile })
    // Clear only the fixture's test unload veto by acknowledging this exact
    // draft through its normal consent API; no production storage is removed.
    await page.evaluate(async owner => { const path = '/src/lib/loadouts/draft.svelte.ts'; (await import(/* @vite-ignore */ path)).loadoutDrafts[owner].approveQuit() }, owner)
    await page.reload()
    await installClient(page)
    await page.locator('#plans-tab').click()
    await page.locator('#plans-panel .plan-list button').click()
    await expect(page.locator('#plans-panel').getByRole('combobox', { name: t('en', 'loadouts.calculationPilot'), exact: true }).locator('option:checked'))
      .toHaveText(t('en', 'loadouts.retainedPilot', { name: beta.name }))
    expect(JSON.parse((await state(page, 'characters')).library).plans[0].pilot).toEqual({ name: beta.name, profile: beta.profile })
  })
}

for (const owner of ['fitting', 'characters'] as const) for (const failure of ['replaced', 'corrupt', 'unavailable', 'busy', 'inactive', 'foreground', 'quota', 'conflict'] as const) {
  test(`plan calculation snapshot ${owner}: retains exact owner on ${failure}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const { root, editor, select } = await prepare(page, owner)
    await select.selectOption('roster:alpha')
    const before = await state(page, owner)
    const control = await select.elementHandle()
    await page.evaluate(async ({ owner, failure }) => {
      const key = 'newfitlab.gui.characters.v1', get = Storage.prototype.getItem, set = Storage.prototype.setItem
      if (failure === 'replaced') {
        const roster = JSON.parse(localStorage.getItem(key)!); roster.characters[1].name = 'Replacement'; localStorage.setItem(key, JSON.stringify(roster))
      } else if (failure === 'corrupt') localStorage.setItem(key, '{corrupt synthetic')
      else if (failure === 'unavailable') Storage.prototype.getItem = function(k) { if (k === key) throw Error('denied synthetic'); return get.call(this, k) }
      else if (failure === 'quota') Storage.prototype.setItem = function(k, value) { if (k === 'newfitlab.gui.loadouts.v1') throw Error('quota synthetic'); set.call(this, k, value) }
      else if (failure === 'foreground') { const modal = document.createElement('dialog'); document.body.append(modal); modal.showModal() }
      else if (failure === 'conflict') {
        const library = JSON.parse(localStorage.getItem('newfitlab.gui.loadouts.v1')!); library.revision++; localStorage.setItem('newfitlab.gui.loadouts.v1', JSON.stringify(library))
      } else if (failure === 'busy') { const path = '/src/lib/loadouts/draft.svelte.ts'; (await import(/* @vite-ignore */ path)).loadoutDrafts[owner].busy = true }
    }, { owner, failure })
    const originalBytes = await page.evaluate(() => localStorage.getItem('newfitlab.gui.loadouts.v1'))
    if (failure === 'quota' || failure === 'conflict') {
      await editor.getByRole('button', { name: t('en', 'characters.save'), exact: true }).click()
      await expect(editor.getByRole('status')).toHaveText(t('en', failure === 'quota' ? 'loadouts.storageFailed' : 'loadouts.conflict'))
    } else if (failure === 'inactive' || failure === 'busy' || failure === 'foreground') {
      if (failure === 'inactive') {
        if (owner === 'fitting') await page.keyboard.press('Escape')
        else await page.locator('#skills-tab').click()
      }
      await control!.evaluate(node => { (node as HTMLSelectElement).value = 'untrained'; node.dispatchEvent(new Event('change', { bubbles: true })) })
    } else {
      // selectOption dispatches change without refocusing, so this tests a stale
      // open choice, not a newly refreshed and deliberately chosen roster entry.
      await select.selectOption('roster:beta')
      await expect(editor.getByRole('status')).toHaveText(t('en', 'loadouts.pilotChanged'))
      if (failure === 'corrupt' || failure === 'unavailable') await expect(root.getByRole('alert')).toHaveText(t('en', failure === 'corrupt' ? 'characters.libraryCorrupt' : 'characters.libraryUnavailable'))
    }
    const after = await state(page, owner)
    for (const key of ['plan', 'dirty', 'baseline', 'revision', 'fit', 'past', 'future', 'other', 'evaluations']) expect(after[key]).toEqual(before[key])
    expect(after.library).toEqual(originalBytes)
  })
}

for (const owner of ['fitting', 'characters'] as const) {
  test(`new unsaved plan calculation snapshot ${owner}: cancel preserves it, deliberate discard retires only this owner`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    const { root, editor, select } = await prepare(page, owner)
    const before = await state(page, owner)
    await root.getByRole('button', { name: t('en', 'loadouts.new'), exact: true }).click()
    await select.selectOption('roster:alpha')
    const draft = await state(page, owner)
    expect(draft.baseline).toBe(''); expect(draft.dirty).toBe(true); expect(draft.plan.id).not.toBe('saved-plan')
    await editor.getByRole('button', { name: t('en', 'loadouts.moreActions'), exact: true }).click()
    await root.getByRole('menuitem', { name: t('en', 'loadouts.discardUnsaved'), exact: true }).click()
    await page.locator('.plan-confirm[open]').getByRole('button', { name: t('en', 'workbenchTitle.cancel'), exact: true }).click()
    expect(await state(page, owner)).toEqual(draft)
    await editor.getByRole('button', { name: t('en', 'loadouts.moreActions'), exact: true }).click()
    await root.getByRole('menuitem', { name: t('en', 'loadouts.discardUnsaved'), exact: true }).click()
    await page.locator('.plan-confirm[open]').getByRole('button', { name: t('en', 'characters.confirm'), exact: true }).click()
    const discarded = await state(page, owner)
    expect(discarded.plan).toBeNull()
    for (const key of ['fit', 'past', 'future', 'library', 'other', 'evaluations']) expect(discarded[key]).toEqual(before[key])
  })
}

for (const owner of ['fitting', 'characters'] as const) for (const theme of ['dark', 'light']) {
  test(`plan pilot independently public-source-backed control styles/focus ${owner}/${theme}`, async ({ page, context }, info) => {
    test.skip(info.project.name !== 'new')
    const { root, select } = await prepare(page, owner, theme)
    await page.evaluate(() => {
      const key = 'newfitlab.gui.characters.v1', data = JSON.parse(localStorage.getItem(key)!)
      data.characters[0].name = 'W'.repeat(80); localStorage.setItem(key, JSON.stringify(data))
    })
    await select.focus(); await select.selectOption('roster:alpha'); await select.blur()
    const css = readFileSync('D:/AI/GPT6/EVE-FitLab/style.css', 'utf8')
    expect(css).toContain('.plan-meta select{max-width:260px;background:var(--bg);color:var(--text);border:1px solid var(--line);padding:5px 8px;font-size:11px}')
    const markup = await root.locator('.plan-meta').evaluate(node => node.outerHTML)
    const measure = (node: HTMLSelectElement) => {
      const s = getComputedStyle(node), label = getComputedStyle(node.closest('label')!), meta = getComputedStyle(node.closest('.plan-meta')!)
      return { font: s.fontFamily, size: s.fontSize, weight: s.fontWeight, lineHeight: s.lineHeight, padding: s.padding, border: s.border,
        maxWidth: s.maxWidth, color: s.color, background: s.backgroundColor, outline: s.outline, outlineOffset: s.outlineOffset,
        label: { size: label.fontSize, color: label.color, gap: label.gap }, meta: { gap: meta.gap, bottom: meta.marginBottom, wrap: meta.flexWrap } }
    }
    const old = await context.newPage()
    try {
      await old.route('**/*', route => route.abort())
      await old.setContent(`<body class="${theme === 'light' ? 'light' : ''}">${markup}</body>`)
      await old.evaluate(css => { const style = document.createElement('style'); style.textContent = css; document.head.append(style) }, css)
      const original = old.locator('select')
      expect(await select.evaluate(measure)).toEqual(await original.evaluate(measure))
      await select.focus(); await expect(select).toBeFocused()
      await original.focus(); await expect(original).toBeFocused()
      expect(await select.evaluate(measure)).toEqual(await original.evaluate(measure))
      // Bounds are measured in the current shell, not old absolute screenshot sizes.
      for (const width of [1440, 720, 420]) {
        await page.setViewportSize({ width, height: 900 })
        expect(await root.locator('.plan-meta').evaluate(node => [...node.querySelectorAll('label,select')].some(control => {
          const r = control.getBoundingClientRect(), parent = node.closest('.plan-editor')!.getBoundingClientRect()
          return r.left < parent.left || r.right > parent.right || r.right > innerWidth
        }))).toBe(false)
      }
    } finally { await old.close() }
  })
}
