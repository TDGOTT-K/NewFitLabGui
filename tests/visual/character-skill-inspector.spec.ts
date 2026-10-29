import { expect, test, type Page } from '@playwright/test'
import { CHARACTER_KEY } from '../../src/lib/characters/model'
import { t } from '../../src/lib/i18n/keyed/messages'
import type { TypeDescription } from '../../src/lib/engine/catalog-contract'

type Mode = 'hold' | 'available' | 'unavailable' | 'error' | 'empty' | 'missing-language' | 'wrong-type'
interface Controls { mode: Mode; calls: number[]; release: (typeId: number) => void }
interface IsolatedClient { description?: (typeId: number) => Promise<
  { status: 'available'; value: TypeDescription } | { status: 'unavailable'; reason: unknown }> }

// Isolated normalized GUI fixtures, never presented as successful Host evidence.
async function setup(page: Page, mode: Mode = 'hold') {
  await page.goto('/#characters')
  await expect(page.locator('#character-skill-count')).toBeVisible()
  await page.evaluate(async mode => {
    const path = '/src/lib/characters/adapter.ts'
    const { defaultCharacterSkillClient: client } = await import(/* @vite-ignore */ path) as { defaultCharacterSkillClient: IsolatedClient }
    const pending = new Map<number, (() => void)[]>()
    const controls: Controls = { mode, calls: [], release: id => { pending.get(id)?.forEach(resolve => resolve()); pending.delete(id) } }
    ;(window as unknown as { skillInspectorControls: Controls }).skillInspectorControls = controls
    client.description = async typeId => {
      controls.calls.push(typeId)
      const mode = controls.mode
      if (mode === 'hold') await new Promise<void>(resolve => pending.set(typeId, [...pending.get(typeId) ?? [], resolve]))
      if (mode === 'error') throw new Error('isolated diagnostic must not be echoed')
      if (mode === 'unavailable') return { status: 'unavailable', reason: { key: 'characters.skillsUnavailable', params: {} } }
      const value: TypeDescription = { schemaVersion: 'type-description-v1', engineVersion: 'synthetic-gui-test',
        dataBuild: 1, dataSourceSha256: 'a'.repeat(64), typeId: mode === 'wrong-type' ? 9999 : typeId,
        source: 'official-sde:types.description', textFormat: 'eve-markup', description: mode === 'empty' ? { en: '' }
          : mode === 'missing-language' ? { ja: 'Isolated Japanese-only source' }
          : { en: `Isolated description ${typeId} <b>inert</b>\nsecond line` } }
      return { status: 'available', value }
    }
  }, mode)
  await page.locator('.character-person[data-id="all5"]').click()
  await page.locator('#skill-search').fill('3300')
}
const row = (page: Page) => page.locator('.character-skill[data-skill-type-id="3300"]')
async function mode(page: Page, value: Mode) {
  await page.evaluate(value => { (window as unknown as { skillInspectorControls: Controls }).skillInspectorControls.mode = value }, value)
}
async function release(page: Page, id = 3300) {
  await page.evaluate(id => (window as unknown as { skillInspectorControls: Controls }).skillInspectorControls.release(id), id)
}
const calls = (page: Page) => page.evaluate(() => (window as unknown as { skillInspectorControls: Controls }).skillInspectorControls.calls)

for (const theme of ['dark', 'light'] as const) {
  test(`name and level pointer/focus entries, measured scoped styles and readonly safety (${theme})`, async ({ page }) => {
    await setup(page)
    await page.evaluate(theme => document.documentElement.classList.toggle('light', theme === 'light'), theme)
    const name = row(page).locator('.character-skill-info'), square = row(page).locator('.skill-level-box').nth(2)
    const tip = page.getByRole('tooltip')
    const before = await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
    for (const entry of ['name-pointer', 'name-focus', 'level-pointer', 'level-focus']) {
      const anchor = entry.startsWith('name') ? name : square
      if (entry.endsWith('pointer')) await anchor.hover(); else await anchor.focus()
      await expect(tip).toBeVisible()
      await expect(tip).toHaveAttribute('data-level', entry.startsWith('name') ? 'name' : '3')
      await expect(tip.locator('strong')).toHaveText(entry.startsWith('name')
        ? t('zh-CN', 'characters.skillInspectorName', { name: '射击学' })
        : t('zh-CN', 'characters.skillInspectorLevel', { name: '射击学', level: 3 }))
      await expect(anchor).toHaveAttribute('aria-describedby', 'character-skill-inspector')
      if (entry === 'name-pointer') {
        await expect(tip).toHaveAttribute('data-state', 'loading')
        await expect(tip).toContainText(t('zh-CN', 'characters.skillInspectorLoading'))
        await release(page)
      }
      await expect(tip).toHaveAttribute('data-state', 'available')
      await expect(tip.locator('[data-description-state]')).toHaveText('Isolated description 3300 <b>inert</b>\nsecond line')
      await expect(tip.locator('b')).toHaveCount(0)
      await expect(tip).toContainText(t('zh-CN', 'characters.skillInspectorNote'))
      const styles = await tip.evaluate(element => {
        const css = getComputedStyle(element)
        return { position: css.position, zIndex: css.zIndex, width: css.width, padding: css.padding,
          pointerEvents: css.pointerEvents, background: css.backgroundColor,
          expectedBackground: getComputedStyle(document.querySelector('.character-workspace')!).backgroundColor,
          color: css.color, expectedColor: getComputedStyle(document.body).color,
          border: css.borderWidth, shadow: css.boxShadow, lineHeight: getComputedStyle(element.querySelector('p')!).lineHeight,
          font: css.fontSize, opacity: getComputedStyle(element.querySelector('small')!).opacity,
          rect: element.getBoundingClientRect().toJSON() }
      })
      expect(styles).toMatchObject({ position: 'fixed', zIndex: '2000', width: '340px', padding: '16px',
        pointerEvents: 'none', border: '1px', opacity: '0.6' })
      expect(styles.shadow).toContain('0px 12px 36px')
      expect(styles.background).toBe(styles.expectedBackground)
      expect(styles.color).toBe(styles.expectedColor)
      expect(parseFloat(styles.lineHeight)).toBeCloseTo(parseFloat(styles.font) * 1.6)
      expect(styles.rect.left).toBeGreaterThanOrEqual(10); expect(styles.rect.right).toBeLessThanOrEqual(1430)
      expect(styles.rect.top).toBeGreaterThanOrEqual(10)
      await test.info().attach(`skill-inspector-${theme}-${entry}.png`, { body: await page.screenshot(), contentType: 'image/png' })
      if (entry.endsWith('pointer')) await page.mouse.move(0, 0)
      else await page.locator('#skill-search').focus()
      await expect(tip).toHaveCount(0)
      await expect(anchor).not.toHaveAttribute('aria-describedby', 'character-skill-inspector')
    }
    expect(await calls(page)).toEqual([3300])
    await expect(square).toHaveAttribute('aria-disabled', 'true')
    await expect(square).toHaveAttribute('aria-pressed', 'true')
    expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBe(before)
    await expect(page.locator('.character-edit-footer')).toHaveCount(0)
  })
}

for (const cancellation of ['leave', 'blur', 'scroll', 'window-blur', 'hash', 'filter', 'tab', 'escape'] as const) {
  test(`pending description cannot resurrect after ${cancellation}`, async ({ page }) => {
    await setup(page)
    const name = row(page).locator('.character-skill-info'), tip = page.getByRole('tooltip')
    if (cancellation === 'leave') await name.hover(); else await name.focus()
    await expect(tip).toHaveAttribute('data-state', 'loading')
    if (cancellation === 'leave') await page.mouse.move(0, 0)
    if (cancellation === 'blur') await page.locator('#skill-search').focus()
    if (cancellation === 'scroll') await page.locator('#character-skills').evaluate(element => element.dispatchEvent(new Event('scroll')))
    if (cancellation === 'window-blur') await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    if (cancellation === 'hash') await page.evaluate(() => { location.hash = '#library' })
    if (cancellation === 'filter') await page.locator('#skill-search').fill('3311')
    if (cancellation === 'tab') await page.locator('#plans-tab').click()
    if (cancellation === 'escape') await page.keyboard.press('Escape')
    await expect(tip).toHaveCount(0)
    await release(page)
    await expect(tip).toHaveCount(0)
    expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBeNull()
  })
}

for (const failure of ['error', 'unavailable', 'wrong-type'] as const) {
  test(`${failure} is honest and a failed cache entry retries on re-entry`, async ({ page }) => {
    await setup(page, failure)
    const name = row(page).locator('.character-skill-info'), tip = page.getByRole('tooltip')
    await name.hover()
    await expect(tip).toHaveAttribute('data-state', failure === 'unavailable' ? 'unavailable' : 'error')
    await expect(tip).not.toContainText('isolated diagnostic')
    await page.mouse.move(0, 0); await mode(page, 'available'); await name.hover()
    await expect(tip).toHaveAttribute('data-state', 'available')
    expect(await calls(page)).toEqual([3300, 3300])
  })
}

test('out-of-order results retain the new skill and never invent missing language or empty text', async ({ page }) => {
  await setup(page)
  await row(page).locator('.character-skill-info').focus()
  await expect(page.getByRole('tooltip')).toHaveAttribute('data-state', 'loading')
  await page.locator('#skill-search').fill('3311')
  await mode(page, 'empty')
  await page.locator('.character-skill-info').focus()
  await expect(page.getByRole('tooltip')).toHaveAttribute('data-skill-type-id', '3311')
  await expect(page.getByRole('tooltip').locator('[data-description-state="empty"]')).toBeAttached()
  await release(page)
  await expect(page.getByRole('tooltip')).toHaveAttribute('data-skill-type-id', '3311')
  await page.locator('#skill-search').fill('3312'); await mode(page, 'missing-language')
  await page.locator('.character-skill-info').focus()
  await expect(page.getByRole('tooltip')).toHaveAttribute('data-state', 'unavailable')
  await expect(page.getByRole('tooltip')).toContainText(t('zh-CN', 'characters.skillInspectorUnavailable'))
  await expect(page.getByRole('tooltip')).not.toContainText('Japanese-only')
})

test('inspection preserves level preview, keyboard edits, dirty Cancel and explicit Save ownership', async ({ page }) => {
  await setup(page, 'available')
  await page.locator('#character-add').click()
  await page.getByRole('menuitem', { name: t('zh-CN', 'characters.newCustom'), exact: true }).click()
  await page.getByRole('textbox', { name: t('zh-CN', 'characters.name'), exact: true }).fill('Isolated inspector draft')
  await page.getByRole('button', { name: t('zh-CN', 'characters.create'), exact: true }).click()
  await page.locator('#skill-search').fill('3300')
  const squares = row(page).locator('.skill-level-box'), tip = page.getByRole('tooltip')
  await squares.nth(2).hover()
  await expect(row(page).locator('.preview-lit')).toHaveCount(3)
  await expect(row(page).locator('.skill-level-box[aria-pressed="true"]')).toHaveCount(0)
  await expect(tip).toHaveAttribute('data-level', '3')
  await page.mouse.move(0, 0)
  await expect(row(page).locator('.preview-lit')).toHaveCount(0)
  await squares.nth(2).focus(); await page.keyboard.press('Enter')
  await expect(squares.nth(2)).toHaveAttribute('aria-pressed', 'true')
  const notice = await page.locator('#character-status').textContent()
  await row(page).locator('.character-skill-info').focus()
  await expect(tip).toHaveAttribute('data-level', 'name')
  expect(await page.locator('#character-status').textContent()).toBe(notice)
  expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBeNull()
  await page.locator('a[href="#library"]').first().click()
  await page.getByRole('dialog').getByRole('button', { name: t('zh-CN', 'workbenchTitle.cancel'), exact: true }).click()
  await expect(page.locator('.character-edit-footer')).toContainText('Isolated inspector draft')
  await expect(squares.nth(2)).toHaveAttribute('aria-pressed', 'true')
  await page.locator('#character-save').click()
  const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), CHARACTER_KEY)
  expect(saved.characters[0].profile).toEqual({ defaultLevel: 0, levels: { 3300: 3 } })
  await squares.nth(2).focus()
  await expect(tip).toHaveAttribute('data-level', '3')
  await expect(squares.nth(2)).toHaveAttribute('aria-disabled', 'true')
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), CHARACTER_KEY)).toEqual(saved)
})
