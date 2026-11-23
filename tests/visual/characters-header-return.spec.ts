import { expect, test, type Page } from '@playwright/test'
import fixture from '../../reference/fixture.json' with { type: 'json' }
import { CHARACTER_KEY } from '../../src/lib/characters/model'

const fitId = 'personal-12345678-1234-1234-1234-123456789abc'
const fitName = 'Synthetic Characters return fit'
const draftName = 'Unsaved fitting name'
const characterName = 'Unsaved character'
const libraryLink = (page: Page) => page.getByRole('link', { name: '装配库', exact: true })
const charactersLink = (page: Page) => page.getByRole('link', { name: '角色管理', exact: true })
const editor = (page: Page) => page.locator('#editor-page')
const library = (page: Page) => page.locator('#library-page')
const discardDialog = (page: Page) => page.locator('.character-action-dialog')

async function openSavedFit(page: Page) {
  await page.addInitScript(({ fitId, fitName, hullTypeId }) => {
    const fit = {
      id: fitId, name: fitName, characterName: '', notes: '', tags: [],
      request: {
        schemaVersion: 'fit-eval-v1', hullTypeId, modules: [], drones: [], cargo: null,
        implants: [], boosters: [], skills: { defaultLevel: 0, levels: {} },
      },
    }
    let library = { version: 1, fits: [fit], selectedId: fitId as string | null }
    const harness = window as unknown as { fitlabPersonalFits: unknown; fitWrites: string[] }
    harness.fitWrites = []
    const reply = () => ({ ok: true, library: structuredClone(library) })
    harness.fitlabPersonalFits = {
      list: async () => reply(),
      select: async (id: string) => {
        harness.fitWrites.push('select:' + id)
        library.selectedId = id
        return reply()
      },
      save: async () => {
        harness.fitWrites.push('save')
        return { ok: false, code: 'LIBRARY_IO' }
      },
      delete: async (id: string) => {
        harness.fitWrites.push('delete:' + id)
        library = { version: 1, fits: [], selectedId: null }
        return reply()
      },
    }
  }, { fitId, fitName, hullTypeId: fixture.fits[0]!.shipId })
  await page.goto('/#library')
  await expect(editor(page).locator('h1')).toHaveText(fitName)
}

async function snapshot(page: Page) {
  return page.evaluate(async key => {
    const store = '/src/lib/workbench/store.svelte.ts'
    const records = '/src/lib/library/personal.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ store)
    const { personalLibrary } = await import(/* @vite-ignore */ records)
    return {
      fit: workbench.snapshot(), past: workbench.past, future: workbench.future,
      dirty: workbench.dirty, deleted: workbench.editorDeleted, selectedId: personalLibrary.selectedId,
      records: personalLibrary.fits, characters: localStorage.getItem(key),
      writes: (window as unknown as { fitWrites: string[] }).fitWrites,
    }
  }, CHARACTER_KEY)
}

async function editCharacter(page: Page) {
  await page.getByRole('button', { name: '新增角色或文件夹' }).click()
  await page.getByRole('menuitem', { name: '新建自定义角色', exact: true }).click()
  await page.getByRole('textbox', { name: '角色名称', exact: true }).fill(characterName)
  await page.getByRole('button', { name: '创建', exact: true }).click()
  await expect(page.locator('.character-edit-footer')).toContainText(characterName)
}

test.beforeEach(({}, info) => test.skip(info.project.name !== 'new', 'New GUI regression only'))

test('direct Characters entry defaults to the Library link', async ({ page }) => {
  await page.goto('/#characters')
  await expect(charactersLink(page)).toHaveAttribute('aria-current', 'page')
  await expect(libraryLink(page)).toHaveAttribute('href', '#library')
  await libraryLink(page).click()
  await expect(page).toHaveURL(/#library$/)
  await expect(library(page)).toBeVisible()
  await expect(libraryLink(page)).toHaveAttribute('aria-current', 'page')
})

test('clean Characters return follows the last fitting or Library visit', async ({ page }) => {
  await openSavedFit(page)
  const before = await snapshot(page)
  await charactersLink(page).click()
  await expect(page).toHaveURL(/#characters$/)
  await expect(libraryLink(page)).toHaveAttribute('href', '#fitting')
  await libraryLink(page).press('Enter')
  await expect(page).toHaveURL(/#fitting$/)
  await expect(editor(page).locator('h1')).toHaveText(fitName)
  await expect(libraryLink(page)).toHaveAttribute('href', '#library')
  await expect(libraryLink(page)).toHaveAttribute('aria-current', 'page')

  await libraryLink(page).click()
  await expect(library(page)).toBeVisible()
  await charactersLink(page).click()
  await expect(page).toHaveURL(/#characters$/)
  await expect(libraryLink(page)).toHaveAttribute('href', '#library')
  await libraryLink(page).click()
  await expect(page).toHaveURL(/#library$/)
  await expect(library(page)).toBeVisible()
  expect(await snapshot(page)).toEqual(before)
})

test('dirty Characters return cancels or discards only the character draft', async ({ page }) => {
  await openSavedFit(page)
  for (const name of [draftName, 'Later fitting name']) {
    await page.locator('#rename-fit').click()
    await page.locator('.fit-name-input').fill(name)
    await page.locator('.fit-name-input').press('Enter')
  }
  await page.locator('#undo').click()
  await expect(editor(page).locator('h1')).toHaveText(draftName)
  await expect(page.locator('#undo')).toBeEnabled()
  await expect(page.locator('#redo')).toBeEnabled()
  const before = await snapshot(page)
  expect(before.dirty).toBe(true)

  await charactersLink(page).click()
  await editCharacter(page)
  await expect(libraryLink(page)).toHaveAttribute('href', '#fitting')
  await libraryLink(page).click()
  await expect(discardDialog(page)).toContainText('尚有未保存的角色修改，是否放弃？')
  await discardDialog(page).getByRole('button', { name: '取消', exact: true }).click()
  await expect(page).toHaveURL(/#characters$/)
  await expect(page.locator('.character-edit-footer')).toContainText(characterName)
  await expect(libraryLink(page)).toHaveAttribute('href', '#fitting')
  expect(await snapshot(page)).toEqual(before)

  await libraryLink(page).press('Enter')
  await expect(discardDialog(page)).toBeVisible()
  await discardDialog(page).getByRole('button', { name: '放弃修改', exact: true }).click()
  await expect(page).toHaveURL(/#fitting$/)
  await expect(editor(page).locator('h1')).toHaveText(draftName)
  expect(await snapshot(page)).toEqual(before)
  await charactersLink(page).click()
  await expect(page.locator('#characters-page')).toBeVisible()
  await expect(page.locator('.character-edit-footer')).toHaveCount(0)
})

test('deletion during the Characters guard updates the link and confirmed destination', async ({ page }) => {
  await openSavedFit(page)
  await charactersLink(page).click()
  await editCharacter(page)
  await expect(libraryLink(page)).toHaveAttribute('href', '#fitting')
  await libraryLink(page).click()
  await expect(discardDialog(page)).toBeVisible()
  const before = await snapshot(page)
  // Complete the owned delete while the prompt is open so the test can check
  // the pending link, independently of the app's fallback on entering #fitting.
  expect(await page.evaluate(async id => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    return workbench.deletePersonal(id)
  }, fitId)).toBe(true)
  await expect(libraryLink(page)).toHaveAttribute('href', '#library')
  const afterDelete = await snapshot(page)
  expect(afterDelete).toEqual({
    ...before, deleted: true, selectedId: null, records: [], writes: [...before.writes, 'delete:' + fitId],
  })

  await page.evaluate(() => {
    const seen: string[] = []
    Object.assign(window, { returnHashes: seen })
    addEventListener('hashchange', event => seen.push(new URL(event.newURL).hash))
  })
  await discardDialog(page).getByRole('button', { name: '放弃修改', exact: true }).click()
  await expect(page).toHaveURL(/#library$/)
  await expect(library(page)).toBeVisible()
  await expect(editor(page)).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { returnHashes: string[] }).returnHashes)).toEqual(['#library'])
  expect(await snapshot(page)).toEqual(afterDelete)
})
