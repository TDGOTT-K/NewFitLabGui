import { expect, test, type Page } from '@playwright/test'
import { resolve, sep } from 'node:path'
import { CHARACTER_KEY } from '../../src/lib/characters/model'

// Isolated, explicitly synthetic GUI records. No Host replies or old storage are supplied.
const library = { characters: [{ id: 'dialog-fixture', name: 'Fixture Pilot', folder: '',
  profile: { defaultLevel: 0, levels: { 3300: 3 } } }], folders: [] }
async function setup(page: Page, theme: string) {
  const root = resolve('dist')
  await page.addInitScript(({ key, library, theme }) => {
    localStorage.setItem('fitlab-language', 'zh-CN')
    localStorage.setItem('fitlab.theme', theme)
    if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify(library))
  }, { key: CHARACTER_KEY, library, theme })
  await page.route('https://images.evetech.net/**', route => route.abort())
  await page.route('http://character-dialog.localhost/**', route => {
    const pathname = new URL(route.request().url()).pathname
    const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname))
    return file.startsWith(root + sep) ? route.fulfill({ path: file }) : route.abort()
  })
  await page.goto('http://character-dialog.localhost/#characters')
  await expect(page.locator('[data-id="dialog-fixture"]')).toBeVisible()
}
const prompt = (page: Page) => page.locator('.character-action-dialog[open]')
const stored = (page: Page) => page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
async function action(page: Page, name: string) {
  await page.locator('[data-id="dialog-fixture"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name, exact: true }).click()
}
async function selectedInput(page: Page, value: string) {
  const input = prompt(page).getByRole('textbox')
  await expect(input).toBeFocused()
  await expect(input).toHaveValue(value)
  expect(await input.evaluate((node: HTMLInputElement) => [node.selectionStart, node.selectionEnd])).toEqual([0, value.length])
  // Measured against the active old handler/CSS in standards mode, 1440x900.
  await expect(prompt(page)).toHaveCSS('box-sizing', 'border-box')
  await expect(prompt(page)).toHaveCSS('width', '410px')
  await expect(prompt(page)).toHaveCSS('height', '247px')
  await expect(prompt(page).locator('.flow-head')).toHaveCSS('padding', '12px 18px')
  await expect(prompt(page).locator('.flow-head button')).toHaveCSS('padding', '7px 11px')
  await expect(prompt(page).locator('.flow-head button')).toHaveCSS('border-top-width', '1px')
  await expect(prompt(page).locator('.flow-body')).toHaveCSS('max-height', '585px')
  await expect(prompt(page).locator('.flow-body')).toHaveCSS('overflow-y', 'auto')
  await expect(input).toHaveCSS('margin-bottom', '12px')
  await expect(input).toHaveCSS('height', '39.5px')
}
for (const theme of ['dark', 'light']) {
  test(`${theme}: copy prompt selects its name; direct typing creates only a draft and Escape cancels the next prompt`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Production renderer interaction, not reference capture')
    await setup(page, theme)
    const before = await stored(page)
    await action(page, '创建副本')
    await selectedInput(page, 'Fixture Pilot · 副本')
    await page.keyboard.type('Replacement Pilot')
    await page.keyboard.press('Enter')
    await expect(prompt(page)).toHaveCount(0)
    await expect(page.locator('.character-edit-footer')).toContainText('Replacement Pilot')
    expect(await stored(page)).toBe(before)
    await page.getByRole('button', { name: '结束编辑', exact: true }).click()
    await expect(prompt(page)).toContainText('未保存的修改')
    await expect(prompt(page).getByRole('textbox')).toHaveCount(0)
    await page.getByRole('button', { name: '放弃修改', exact: true }).click()
    await action(page, '创建副本')
    await selectedInput(page, 'Fixture Pilot · 副本')
    await page.keyboard.type('Never saved')
    await page.keyboard.press('Escape')
    await expect(prompt(page)).toHaveCount(0)
    expect(await stored(page)).toBe(before)
    await expect(page.locator('.character-edit-footer')).toHaveCount(0)
  })
  test(`${theme}: rename selects the saved name, Enter replaces it, cancellation and reload preserve exact skills`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Production renderer interaction, not reference capture')
    await setup(page, theme)
    const before = await stored(page)
    await action(page, '修改名称')
    await selectedInput(page, 'Fixture Pilot')
    await page.keyboard.type('Cancelled Pilot')
    await prompt(page).getByRole('button', { name: '取消', exact: true }).click()
    expect(await stored(page)).toBe(before)
    await action(page, '修改名称')
    await selectedInput(page, 'Fixture Pilot')
    await page.keyboard.type('Renamed Pilot')
    await page.keyboard.press('Enter')
    await expect(prompt(page)).toHaveCount(0)
    await expect(page.locator('[data-id="dialog-fixture"]')).toContainText('Renamed Pilot')
    expect(JSON.parse((await stored(page))!)).toEqual({ ...library, characters: [{ ...library.characters[0], name: 'Renamed Pilot' }] })
    const saved = await stored(page)
    await page.reload()
    await expect(page.locator('[data-id="dialog-fixture"]')).toContainText('Renamed Pilot')
    expect(await stored(page)).toBe(saved)
  })
  test(`${theme}: new-character prompt focuses an empty name and rejects blank Enter`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Production renderer interaction, not reference capture')
    await setup(page, theme)
    const before = await stored(page)
    await page.locator('#character-add').click()
    await page.getByRole('menuitem', { name: '新建自定义角色', exact: true }).click()
    await selectedInput(page, '')
    await page.keyboard.press('Enter')
    await expect(prompt(page)).toBeVisible()
    expect(await stored(page)).toBe(before)
    await page.keyboard.type('New Pilot')
    await page.keyboard.press('Enter')
    await expect(page.locator('.character-edit-footer')).toContainText('New Pilot')
    expect(await stored(page)).toBe(before)
  })
}
