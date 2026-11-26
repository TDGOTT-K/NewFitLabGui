import { expect, test, type Page } from '@playwright/test'
import { resolve, sep } from 'node:path'
import { CHARACTER_KEY, type CharacterStorage } from '../../src/lib/characters/model'
import fixture from '../../src/lib/characters/skill-order.fixture.json' with { type: 'json' }

// Retained public metadata replay only. Profiles are synthetic; no calculation,
// prerequisite/SP response, real account, clipboard or live Host is provided.
const library: CharacterStorage = { folders: [], characters: [
  { id: 'alpha', name: 'Alpha', folder: '', profile: { defaultLevel: 0, levels: { 3300: 3 } } },
  { id: 'beta', name: 'Beta', folder: '', profile: { defaultLevel: 5, levels: { 3300: 0 } } },
] }
const raw = (page: Page) => page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
const skill = (page: Page, id: number) => page.locator(`[data-skill-type-id="${id}"]`)
const person = (page: Page, id: string) => page.locator(`.character-person[data-id="${id}"]`)
const gunnery = (page: Page) => page.locator('[data-skill-group="255"]')
const order = (page: Page) => gunnery(page).locator('[data-skill-type-id]').evaluateAll(rows =>
  rows.map(row => Number(row.getAttribute('data-skill-type-id'))))

for (const theme of ['dark', 'light']) {
  test(`${theme}: official Chinese order preserves search, expansion, exact levels and explicit Save ownership`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Production renderer only, not reference capture')
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.addInitScript(({ fixture, library, key, theme }) => {
      localStorage.setItem('fitlab-language', 'zh-CN'); localStorage.setItem('fitlab.theme', theme)
      localStorage.setItem(key, JSON.stringify(library))
      const unavailable = () => Promise.resolve({ ok: false as const,
        error: { code: 'ENGINE_CLOSED', message: 'Metadata replay only; computation unavailable' } })
      Object.assign(window, { fitlabEngine: {
        engineInfo: () => Promise.resolve({ ok: true, result: structuredClone(fixture.engineInfo) }),
        searchCatalog: (params: { offset?: number; categoryId?: number; query?: string }) => {
          const page = fixture.pages.find(page => page.offset === (params.offset ?? 0))
          return params.categoryId === 16 && !params.query && page
            ? Promise.resolve({ ok: true, result: structuredClone(page) }) : unavailable()
        },
        evaluateFit: unavailable, catalogType: unavailable, catalogCharges: unavailable,
      } })
    }, { fixture, library, key: CHARACTER_KEY, theme })
    const root = resolve('dist')
    await page.route('https://**/*', route => route.abort())
    await page.route('http://skill-order.localhost/**', route => {
      const path = new URL(route.request().url()).pathname
      const file = resolve(root, '.' + (path === '/' ? '/index.html' : path))
      return file.startsWith(root + sep) ? route.fulfill({ path: file }) : route.abort()
    })
    await page.goto('http://skill-order.localhost/#characters')
    await person(page, 'alpha').click()
    const original = await raw(page)
    await expect(page.locator('.character-skill')).toHaveCount(1)
    await expect(skill(page, 3300).locator('[aria-pressed="true"]')).toHaveCount(3)
    await page.locator('#skills-learned').uncheck()
    await expect(page.locator('.character-skill')).toHaveCount(511)
    await expect(page.locator('.character-skill-group')).toHaveCount(24)
    expect(await order(page)).toEqual(fixture.gunneryOrder)
    await gunnery(page).locator('summary').click()
    await expect(gunnery(page)).toHaveJSProperty('open', true)
    await gunnery(page).scrollIntoViewIfNeeded()
    // Small review original of the changed order, not a new frozen baseline.
    await page.locator('#character-skills').screenshot({ path: info.outputPath(`chinese-skill-order-${theme}.png`) })
    await gunnery(page).locator('summary').click()
    await expect(gunnery(page)).toHaveJSProperty('open', false)
    await page.locator('#skills-learned').check()
    const smallEnergy = fixture.pages.flatMap(page => page.types).find(type => type.typeId === 3303)!
    for (const query of [smallEnergy.names.zh, smallEnergy.name, smallEnergy.names.de, '3303']) {
      await page.locator('#skill-search').fill(query)
      await expect(page.locator('.character-skill')).toHaveCount(1)
      await expect(skill(page, 3303)).toBeVisible()
      await expect(gunnery(page)).toHaveJSProperty('open', true)
      await expect(page.locator('#skills-learned')).toBeChecked()
    }
    await page.locator('#skill-search').fill('')
    await expect(gunnery(page)).toHaveJSProperty('open', false)
    expect(await raw(page)).toBe(original)
    await person(page, 'alpha').click({ button: 'right' })
    await page.getByRole('menuitem', { name: '编辑角色', exact: true }).click()
    await page.locator('#skill-search').fill('3300')
    await skill(page, 3300).locator('.skill-level-box').nth(3).click()
    await expect(skill(page, 3300).locator('[aria-pressed="true"]')).toHaveCount(4)
    await skill(page, 3300).locator('.skill-level-box').nth(3).click()
    await expect(skill(page, 3300).locator('[aria-pressed="true"]')).toHaveCount(0)
    expect(await raw(page)).toBe(original)
    await page.getByRole('button', { name: '结束编辑', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click()
    await expect(page.locator('.character-edit-footer')).toBeVisible()
    // A failed explicit Save must leave the draft/guard alive and both profiles untouched.
    await page.evaluate(key => {
      const original = Storage.prototype.setItem
      Storage.prototype.setItem = function (name, value) {
        if (name === key) throw new DOMException('Synthetic quota failure', 'QuotaExceededError')
        original.call(this, name, value)
      }
      Object.assign(window, { restoreSkillOrderStorage: () => { Storage.prototype.setItem = original } })
    }, CHARACTER_KEY)
    await page.locator('#character-save').click()
    await expect(page.locator('.character-edit-footer')).toBeVisible()
    expect(await raw(page)).toBe(original)
    await page.evaluate(() => (window as unknown as { restoreSkillOrderStorage(): void }).restoreSkillOrderStorage())
    await page.locator('#character-save').click()
    await expect(page.locator('.character-edit-footer')).toHaveCount(0)
    const saved = JSON.parse((await raw(page))!) as CharacterStorage
    expect(saved).toEqual({ ...library, characters: [{ ...library.characters[0]!, profile: { defaultLevel: 0, levels: { 3300: 0 } } }, library.characters[1]!] })
    await person(page, 'beta').click()
    await expect(page.locator('.character-skill')).toHaveCount(510)
    await page.locator('#skill-search').fill('3300')
    await expect(skill(page, 3300).locator('[aria-pressed="true"]')).toHaveCount(0)
    const readOnlyLevel = skill(page, 3300).locator('.skill-level-box').first()
    await expect(readOnlyLevel).toBeDisabled()
    await readOnlyLevel.dispatchEvent('click')
    await expect(skill(page, 3300).locator('[aria-pressed="true"]')).toHaveCount(0)
    expect(JSON.parse((await raw(page))!)).toEqual(saved)
    await expect(page.locator('#character-skill-points strong')).toHaveText('—')
    expect(errors).toEqual([])
  })
}
