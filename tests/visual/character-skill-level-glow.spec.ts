import { expect, test } from '@playwright/test'
import { CHARACTER_KEY } from '../../src/lib/characters/model'
import { t } from '../../src/lib/i18n/keyed/messages'

const syntheticRoster = JSON.stringify({ folders: [], characters: [
  { id: 'fixture-0', name: 'Alpha', folder: '', profile: { defaultLevel: 0, levels: { 3300: 3 } } },
] })
const previewShadow = 'rgba(101, 189, 202, 0.6) 0px 0px 8px 0px'
const measuredAccents = {
  dark: '0.52549 0.796078 0.815686',
  light: '0.0901961 0.427451 0.470588',
}

for (const theme of ['dark', 'light'] as const) {
  test(`only the editable hovered skill square gets the measured accent glow (${theme})`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'GUI-only computed-style check')
    await page.addInitScript(({ key, raw }) => localStorage.setItem(key, raw), { key: CHARACTER_KEY, raw: syntheticRoster })
    await page.goto('/#characters')
    await page.evaluate(theme => document.documentElement.classList.toggle('light', theme === 'light'), theme)

    const alpha = page.locator('.character-person[data-id="fixture-0"]')
    const search = page.locator('#skill-search')
    const row = page.locator('.character-skill[data-skill-type-id="3300"]')
    const squares = row.locator('.skill-level-box')
    const pressed = row.locator('.skill-level-box[aria-pressed="true"]')
    const preview = row.locator('.preview-lit')
    const fourth = squares.nth(3)
    const savedBytes = () => page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)

    await alpha.click()
    await search.fill('射击学')
    await expect(squares).toHaveCount(5)
    await expect(fourth).toBeDisabled()
    await fourth.hover()
    await expect(preview).toHaveCount(4)
    await expect(fourth).toHaveCSS('box-shadow', previewShadow)
    await fourth.press('Enter')
    await expect(pressed).toHaveCount(3)

    await alpha.click({ button: 'right' })
    await page.getByRole('menuitem', { name: t('zh-CN', 'characters.edit'), exact: true }).click()
    await search.fill('射击学')
    await expect(fourth).toBeEnabled()
    await fourth.hover()
    await expect(preview).toHaveCount(4)
    await expect(pressed).toHaveCount(3)
    await expect(fourth).toHaveCSS('width', '16px')
    await expect(fourth).toHaveCSS('height', '16px')
    await expect(fourth).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, -1)')
    for (const i of [0, 1, 2]) await expect(squares.nth(i)).toHaveCSS('box-shadow', previewShadow)
    await expect(squares.nth(4)).toHaveCSS('box-shadow', 'none')
    await expect(fourth).toHaveCSS('box-shadow', `color(srgb ${measuredAccents[theme]} / 0.55) 0px 0px 6px 0px`)
    await page.mouse.move(0, 0)
    await expect(preview).toHaveCount(0)
    await expect(fourth).toHaveCSS('box-shadow', 'none')
    await expect(pressed).toHaveCount(3)
    expect(await savedBytes()).toBe(syntheticRoster)

    await fourth.click()
    await expect(pressed).toHaveCount(4)
    await fourth.click()
    await expect(pressed).toHaveCount(0)
    await squares.nth(1).press('Space')
    await expect(pressed).toHaveCount(2)
    await squares.nth(1).press('Enter')
    await expect(pressed).toHaveCount(0)
    await page.getByRole('button', { name: t('zh-CN', 'characters.endEdit'), exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: t('zh-CN', 'characters.discard'), exact: true }).click()
    await expect(pressed).toHaveCount(3)
    expect(await savedBytes()).toBe(syntheticRoster)
  })
}
