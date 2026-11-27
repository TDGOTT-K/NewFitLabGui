import { expect, test, type Page } from '@playwright/test'
import { CHARACTER_KEY } from '../../src/lib/characters/model'
import { t } from '../../src/lib/i18n/keyed/messages'
import type { Availability } from '../../src/lib/catalog/types'
import type { TypeDescription } from '../../src/lib/engine/catalog-contract'

// Isolated catalog-seam display/lifecycle controls. These are NOT real Host evidence.
type Mode = 'available' | 'absent' | 'empty' | 'missing-language' | 'unavailable' | 'failed'
interface Controls {
  mode: Mode; delayed: boolean; calls: number[]; release(): void; replace(): void
}
async function prepare(page: Page, theme: string) {
  await page.addInitScript(({ key, theme }) => {
    localStorage.setItem('fitlab-language', 'en'); localStorage.setItem('fitlab.theme', theme)
    localStorage.setItem(key, JSON.stringify({ folders: [{ id: 'fixture-folder', name: 'Fixture Folder' }], characters: [
      { id: 'fixture-alpha', name: 'Alpha', folder: 'fixture-folder', profile: { defaultLevel: 0, levels: { 3300: 3 } } },
    ] }))
  }, { key: CHARACTER_KEY, theme })
  await page.route('https://images.evetech.net/**', route => route.abort())
  await page.goto('/#characters')
  await page.locator('[data-id="fixture-alpha"]').click()
  await page.locator('#skill-search').fill('3300')
  await expect(page.locator('[data-skill-type-id="3300"] .character-skill-info')).toHaveText('Gunnery')
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    const original = workbench.catalogClient, pending: (() => void)[] = []
    const controls: Controls = { mode: 'available', delayed: true, calls: [],
      release: () => pending.splice(0).forEach(resolve => resolve()),
      replace: () => {
        const source = Object.create(original)
        source.description = async (typeId: number): Promise<Availability<TypeDescription>> => {
          controls.calls.push(typeId)
          const mode = controls.mode
          if (controls.delayed) await new Promise<void>(resolve => pending.push(resolve))
          if (mode === 'failed') throw new Error('SYNTHETIC private failure, never display')
          if (mode === 'unavailable') return { status: 'unavailable', reason: 'SYNTHETIC unavailable' }
          return { status: 'available', value: {
            schemaVersion: 'type-description-v1', typeId, engineVersion: 'SYNTHETIC CATALOG CONTROL', dataBuild: 1,
            dataSourceSha256: 'a'.repeat(64), source: 'official-sde:types.description', textFormat: 'eve-markup',
            description: mode === 'absent' ? null : mode === 'empty' ? { en: '' } : mode === 'missing-language' ? { ja: 'SYNTHETIC 日本語' }
              : { en: 'SYNTHETIC <b>literal source</b> & text\n' + 'SYNTHETIC display-only line\n'.repeat(50) },
          } }
        }
        workbench.catalogClient = source
      } }
    Object.assign(window, { skillDetailsControls: controls }); controls.replace()
  })
}
const panel = (page: Page) => page.locator('#character-skill-details')
async function mode(page: Page, mode: Mode, delayed = false) {
  await page.evaluate(({ mode, delayed }) => Object.assign(
    (window as unknown as { skillDetailsControls: Controls }).skillDetailsControls, { mode, delayed }), { mode, delayed })
}
const release = (page: Page) => page.evaluate(() => (window as unknown as { skillDetailsControls: Controls }).skillDetailsControls.release())
async function snapshot(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    return JSON.stringify({ storage: { ...localStorage }, fit: workbench.fit, input: workbench.input,
      past: workbench.past, future: workbench.future, revision: workbench.revision, dirty: workbench.dirty,
      selected: document.querySelector('.character-person[aria-pressed="true"]')?.getAttribute('data-id'),
      status: document.querySelector('#character-status')?.textContent,
      footer: document.querySelector('.character-edit-footer')?.textContent,
      notice: document.querySelector('#character-detail > .source-note')?.textContent,
      search: (document.querySelector('#skill-search') as HTMLInputElement).value,
      levels: [...document.querySelectorAll('.skill-level-box')].map(el => el.getAttribute('aria-pressed')),
    })
  })
}
async function activate(page: Page, entry: 'pointer' | 'Enter' | 'Space') {
  const name = page.locator('[data-skill-type-id="3300"] .character-skill-info')
  if (entry === 'pointer') await name.click()
  else { await name.focus(); await name.press(entry) }
  await expect(panel(page)).toBeVisible()
  await expect(panel(page).locator('#character-skill-details-title')).toHaveText('Gunnery')
  await expect(panel(page).getByRole('button', { name: t('en', 'characters.closeSkillDetails') })).toBeFocused()
}
async function close(page: Page, escape = false) {
  if (escape) await page.keyboard.press('Escape')
  else await panel(page).getByRole('button', { name: t('en', 'characters.closeSkillDetails') }).click()
  await expect(panel(page)).not.toBeVisible()
  await expect(page.locator('[data-skill-type-id="3300"] .character-skill-info')).toBeFocused()
}

for (const theme of ['dark', 'light']) {
  test(`skill-name pointer/Enter/Space opens the measured loading/detail shell without editing (${theme})`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'New modal behavior only')
    await prepare(page, theme)
    const before = await snapshot(page)
    for (const entry of ['pointer', 'Enter', 'Space'] as const) {
      await activate(page, entry)
      await expect(panel(page)).toHaveAttribute('data-state', 'loading')
      await expect(panel(page)).toContainText(t('en', 'characters.skillDetailsLoading'))
      expect(await panel(page).evaluate(node => {
        const shell = getComputedStyle(node), head = getComputedStyle(node.querySelector('.flow-head')!), body = getComputedStyle(node.querySelector('.flow-body')!)
        return { width: node.getBoundingClientRect().width, padding: shell.padding, border: shell.borderWidth,
          box: shell.boxSizing, maxWidth: parseFloat(shell.maxWidth), head: head.padding, body: body.padding, maxHeight: body.maxHeight, overflow: body.overflowY }
      })).toEqual({ width: 410, padding: '0px', border: '1px', box: 'border-box', maxWidth: 1410,
        head: '12px 18px', body: '16px', maxHeight: '585px', overflow: 'auto' })
      await release(page)
      await expect(panel(page)).toHaveAttribute('data-state', 'available')
      await expect(panel(page).locator('[data-description-state]')).toContainText('SYNTHETIC <b>literal source</b> & text')
      await expect(panel(page).locator('[data-description-state] b')).toHaveCount(0)
      expect(await panel(page).locator('.flow-body').evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true)
      if (entry === 'pointer') {
        const path = info.outputPath(`settings-character-details-${theme}.png`)
        await page.screenshot({ path }); await info.attach('skill-details', { path, contentType: 'image/png' })
      }
      await close(page, entry !== 'pointer')
      expect(await snapshot(page)).toBe(before)
    }
    expect(await page.evaluate(() => (window as unknown as { skillDetailsControls: Controls }).skillDetailsControls.calls)).toEqual([3300, 3300, 3300])
  })

  test(`details distinguishes absent/empty/missing/unavailable/error and retries on reentry (${theme})`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Isolated catalog controls, not Host evidence')
    await prepare(page, theme)
    const before = await snapshot(page)
    for (const [value, expected] of [['absent', 'absent'], ['empty', 'available'], ['missing-language', 'unavailable'],
      ['unavailable', 'unavailable'], ['failed', 'error'], ['available', 'available']] as const) {
      await mode(page, value); await activate(page, 'Enter')
      await expect(panel(page)).toHaveAttribute('data-state', expected)
      await expect(panel(page)).toContainText(t('en', 'characters.skillDetailsNote'))
      if (value === 'absent') await expect(panel(page)).toContainText(t('en', 'characters.skillDetailsAbsent'))
      if (value === 'empty') await expect(panel(page).locator('[data-description-state="empty"]')).toHaveText('')
      if (value === 'failed') await expect(panel(page)).toContainText(t('en', 'characters.skillDetailsFailed'))
      if (expected === 'unavailable') await expect(panel(page)).toContainText(t('en', 'characters.infoUnavailable'))
      if (value === 'missing-language') {
        await page.evaluate(async () => {
          const path = '/src/lib/settings/language.svelte.ts', { language } = await import(/* @vite-ignore */ path)
          language.set('ja')
        })
        await expect(panel(page)).toHaveAttribute('data-state', 'available')
        await expect(panel(page).locator('[data-description-state]')).toHaveText('SYNTHETIC 日本語')
        await page.evaluate(async () => {
          const path = '/src/lib/settings/language.svelte.ts', { language } = await import(/* @vite-ignore */ path)
          language.set('en')
        })
        await expect(panel(page)).toHaveAttribute('data-state', 'unavailable')
      }
      await expect(panel(page)).not.toContainText('private failure')
      await close(page); expect(await snapshot(page)).toBe(before)
    }
  })

  test(`closed and replaced owners suppress late reads; dirty Cancel/Discard/Save remain explicit (${theme})`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'New modal lifecycle only')
    await prepare(page, theme)
    const original = await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
    await activate(page, 'pointer'); await close(page, true)
    await mode(page, 'absent'); await activate(page, 'Space')
    await expect(panel(page)).toHaveAttribute('data-state', 'absent')
    await release(page); await expect(panel(page)).toHaveAttribute('data-state', 'absent'); await close(page)
    await mode(page, 'available', true); await activate(page, 'pointer')
    await page.evaluate(() => (window as unknown as { skillDetailsControls: Controls }).skillDetailsControls.replace())
    await expect(panel(page)).not.toBeVisible(); await release(page); await expect(panel(page)).not.toBeVisible()
    await activate(page, 'pointer')
    await page.evaluate(() => { location.hash = '#library' })
    await expect(panel(page)).not.toBeVisible(); await release(page); await expect(panel(page)).not.toBeVisible()
    await page.locator('a[href="#characters"]').first().click()
    await page.locator('[data-id="fixture-alpha"]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: t('en', 'characters.edit'), exact: true }).click()
    await page.locator('#skill-search').fill('3300')
    await page.locator('[data-skill-type-id="3300"] .skill-level-box').nth(3).click()
    await expect(page.locator('#character-status')).toHaveText(t('en', 'characters.mockNotice'))
    const dirty = await snapshot(page)
    await mode(page, 'unavailable'); await activate(page, 'Enter'); await close(page)
    expect(await snapshot(page)).toBe(dirty)
    expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBe(original)
    await page.locator('a[href="#library"]').first().click()
    const consent = page.locator('.character-action-dialog[open]')
    await consent.getByRole('button', { name: t('en', 'workbenchTitle.cancel'), exact: true }).click()
    expect(await snapshot(page)).toBe(dirty)
    await page.locator('#character-save').click()
    await expect(page.locator('#character-status')).toHaveText(t('en', 'characters.saved'))
    const saved = await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
    expect(JSON.parse(saved!).characters[0].profile).toEqual({ defaultLevel: 0, levels: { 3300: 4 } })
    await page.locator('[data-id="fixture-alpha"]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: t('en', 'characters.edit'), exact: true }).click()
    await page.locator('#skill-search').fill('3300'); await page.locator('[data-skill-type-id="3300"] .skill-level-box').nth(1).click()
    await mode(page, 'absent'); await activate(page, 'Enter'); await close(page, true)
    await page.locator('a[href="#library"]').first().click()
    await consent.getByRole('button', { name: t('en', 'characters.discard'), exact: true }).click()
    await expect(page.locator('#characters-page')).not.toBeVisible()
    expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBe(saved)
  })
}
