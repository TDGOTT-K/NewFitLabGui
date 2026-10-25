import { expect, test, type Page } from '@playwright/test'
import { CHARACTER_KEY } from '../../src/lib/characters/model'
import codes from '../../src/lib/share/fixtures.json' with { type: 'json' }

const person = { id: 'synthetic-local-pilot', name: 'Local <b>{name} $&</b>', folder: '',
  profile: { defaultLevel: 5, levels: { 3300: 0, 3311: 3 } } }
async function state(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    return JSON.stringify({ snapshot: workbench.snapshot(), past: workbench.past, future: workbench.future, dirty: workbench.dirty })
  })
}
test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'GUI-only synthetic profile interactions')
  await page.addInitScript(({ key, person }) => {
    localStorage.setItem('fitlab-language', 'en')
    localStorage.setItem(key, JSON.stringify({ characters: [person], folders: [] }))
  }, { key: CHARACTER_KEY, person })
  await page.goto('/#fitting')
})

test('search and cancel do not mutate; selection copies manual skills with atomic undo/redo and no roster writes', async ({ page }) => {
  await page.locator('#rename-fit').click()
  await page.locator('.fit-name-input').fill('Unsaved metadata'); await page.locator('.fit-name-input').press('Enter')
  const before = await state(page)
  const roster = await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
  await page.locator('#pilot').click()
  const dialog = page.locator('#pilot-dialog')
  const search = dialog.locator('input')
  await search.fill('absent'); await expect(dialog.locator('[data-pilot-id]')).toHaveCount(0)
  await search.fill('local'); await expect(dialog.locator('[data-pilot-id]')).toHaveCount(1)
  await expect(dialog.locator('[data-pilot-id] span')).toHaveText(person.name)
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  expect(await state(page)).toBe(before)
  await page.locator('#pilot').click()
  await dialog.locator(`[data-pilot-id="${person.id}"]`).click()
  await expect(dialog).not.toBeVisible()
  await expect(page.locator('#pilot')).toHaveAttribute('title', person.name)
  await expect(page.locator('#editor-page h1')).toHaveText('Unsaved metadata')
  const selected = JSON.parse(await state(page))
  expect(selected.snapshot.fitting.input.skills).toEqual(person.profile)
  expect(selected.snapshot.identity.characterId).toBe(person.id)
  await page.locator('#undo').click()
  expect(JSON.parse(await state(page)).snapshot).toEqual(JSON.parse(before).snapshot)
  await page.locator('#redo').click()
  expect(JSON.parse(await state(page)).snapshot).toEqual(selected.snapshot)
  expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBe(roster)
  await page.evaluate(({ key, person }) => localStorage.setItem(key, JSON.stringify({ characters: [
    { ...person, profile: { defaultLevel: 0, levels: {} } }], folders: [] })), { key: CHARACTER_KEY, person })
  await page.locator('#pilot').click()
  await expect(dialog.locator(`[data-pilot-id="${person.id}"]`)).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.press('Escape')
  expect(JSON.parse(await state(page)).snapshot).toEqual(selected.snapshot)
})

for (const problem of ['corrupt', 'unavailable'] as const) {
  test(`read-only ${problem} roster notice retains the fitting and permits explicit builtin selection`, async ({ page }) => {
    await page.evaluate(({ key, problem }) => {
      if (problem === 'corrupt') localStorage.setItem(key, '{broken')
      else {
        const get = Storage.prototype.getItem
        Storage.prototype.getItem = function (name) { if (name === key) throw new Error('Synthetic denied'); return get.call(this, name) }
      }
    }, { key: CHARACTER_KEY, problem })
    const before = await state(page)
    await page.locator('#pilot').click()
    const dialog = page.locator('#pilot-dialog')
    await expect(dialog.getByRole('alert')).toBeVisible()
    await expect(dialog.locator('[data-pilot-id]')).toHaveCount(2)
    await page.keyboard.press('Escape'); expect(await state(page)).toBe(before)
    await page.locator('#pilot').click(); await dialog.locator('[data-pilot-id="all5"]').click()
    expect(JSON.parse(await state(page)).snapshot.fitting.input.skills).toEqual({ defaultLevel: 5, levels: {} })
    if (problem === 'corrupt') expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBe('{broken')
  })
}

test('imported immutable fit cannot select or replace its pilot snapshot', async ({ page }) => {
  await page.evaluate(async code => {
    const path = '/src/lib/workbench/store.svelte.ts', codec = '/src/lib/share/codec.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const { decodeFitCodes } = await import(/* @vite-ignore */ codec)
    await workbench.importShare(await decodeFitCodes(code))
  }, codes.evf2)
  const before = await state(page)
  await page.locator('#pilot').click()
  await expect(page.locator('#pilot-dialog [data-pilot-id]:enabled')).toHaveCount(0)
  await page.keyboard.press('Escape'); expect(await state(page)).toBe(before)
})
