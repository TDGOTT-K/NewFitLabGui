import { expect, test, type Page } from '@playwright/test'
import { resolve, sep } from 'node:path'
import { CHARACTER_KEY } from '../../src/lib/characters/model'
import { CHARACTER_DRAFT_KEY } from '../../src/lib/characters/session-draft'
import { t } from '../../src/lib/i18n/keyed/messages'
import { dispatchPasteSave, pasteSavePayload } from '../helpers/character-paste-save'
import { characterLibraryRaw, characterSessionRaw, copySessionAlpha, exerciseCharacterSessionDraft, level,
  reloadCharacterDocument, savedSession, sessionDraftLibrary } from '../helpers/character-session-draft'

type Failure = 'none' | 'session-corrupt' | 'session-read' | 'session-stale' | 'session-write' | 'library-corrupt' | 'library-read'
interface Controls { denyLibraryWrite: boolean; denySessionWrite: boolean; denyRetirement: boolean; sessionReads: number; sessionRaw(): string | null; libraryRaw(): string | null }
declare global { interface Window { characterSessionFixture: Controls } }
async function setup(page: Page, failure: Failure = 'none', theme = 'dark') {
  await page.addInitScript(({ libraryKey, sessionKey, library, failure, theme }) => {
    const local = window.localStorage, session = window.sessionStorage, get = Storage.prototype.getItem, set = Storage.prototype.setItem
    local.setItem('fitlab-language', 'en'); local.setItem('fitlab.theme', theme)
    if (!session.getItem('character-session-fixture-seeded')) {
      local.setItem(libraryKey, failure === 'library-corrupt' ? '{synthetic corrupt library' : JSON.stringify(library))
      if (failure !== 'none') session.setItem(sessionKey, failure === 'session-corrupt' ? '{synthetic corrupt draft' : JSON.stringify({
        version: 1, selectedId: failure === 'session-stale' ? 'unknown-owner' : 'session-alpha', original: null,
        draft: { ...library.characters[0], id: 'synthetic-cached-copy', name: 'Cached synthetic copy' },
      }))
      session.setItem('character-session-fixture-seeded', 'yes')
    }
    const controls: Controls = { denyLibraryWrite: false, denySessionWrite: failure === 'session-write', denyRetirement: false, sessionReads: 0,
      sessionRaw: () => get.call(session, sessionKey), libraryRaw: () => get.call(local, libraryKey) }
    window.characterSessionFixture = controls
    Storage.prototype.getItem = function(key) {
      if (this === session && key === sessionKey) {
        controls.sessionReads++
        if (failure === 'session-read') throw new Error('Synthetic session read denial')
      }
      if (this === local && key === libraryKey && failure === 'library-read') throw new Error('Synthetic library read denial')
      return get.call(this, key)
    }
    Storage.prototype.setItem = function(key, value) {
      if (this === local && key === libraryKey && controls.denyLibraryWrite ||
        this === session && key === sessionKey && (value === 'null' ? controls.denyRetirement : controls.denySessionWrite)) throw new Error('Synthetic write quota')
      return set.call(this, key, value)
    }
    // Explicit synthetic metadata transport only; computation always unavailable.
    const ok = (result: unknown) => Promise.resolve({ ok: true as const, result })
    const unavailable = () => Promise.resolve({ ok: false as const, error: { code: 'ENGINE_UNAVAILABLE', message: 'Synthetic unavailable computation' } })
    Object.assign(window, { fitlabEngine: {
      engineInfo: () => ok({ schemaVersion: 'fit-eval-v1', engineVersion: 'synthetic', dataBuild: 3503375,
        dataSourceSha256: 'synthetic', unsupported: [], categories: [{ categoryId: 16,
          groups: [{ groupId: 255, name: 'Synthetic group', published: true }] }] }),
      searchCatalog: (params: { categoryId?: number; offset?: number }) => ok({ total: params.categoryId === 16 ? 2 : 0,
        offset: params.offset ?? 0, types: params.categoryId === 16 ? [3300, 3302].map(typeId => ({
          typeId, groupId: 255, categoryId: 16, published: true, name: `Synthetic skill ${typeId}`,
          names: { en: `Synthetic skill ${typeId}` }, groupNames: { en: 'Synthetic group' }, categoryNames: { en: 'Synthetic category' },
        })).slice(params.offset ?? 0) : [] }),
      catalogType: unavailable, catalogCharges: unavailable, evaluateFit: unavailable,
    } })
  }, { libraryKey: CHARACTER_KEY, sessionKey: CHARACTER_DRAFT_KEY, library: sessionDraftLibrary, failure, theme })
  const root = resolve('dist')
  await page.route('https://images.evetech.net/**', route => route.abort())
  await page.route('http://character-session.localhost/**', route => {
    const pathname = new URL(route.request().url()).pathname
    const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname))
    return file.startsWith(root + sep) ? route.fulfill({ path: file }) : route.abort()
  })
  await page.goto('http://character-session.localhost/#characters')
  await expect(page.locator('#character-skill-count')).toBeVisible()
}
test.beforeEach(({}, info) => test.skip(info.project.name !== 'new', 'Production character session lifecycle'))

test('document reload reopens an unsaved copy without writing the roster', async ({ page }, info) => {
  await setup(page)
  const before = await characterLibraryRaw(page)
  await copySessionAlpha(page)
  await reloadCharacterDocument(page)
  await expect(page.locator('.character-edit-footer span')).toHaveText(t('en', 'characters.editing', { name: 'Synthetic draft {copy}' }))
  expect(await characterLibraryRaw(page)).toBe(before)
  await page.screenshot({ path: info.outputPath('character-draft-restored.png') })
})

test('Paste Cancel and write denial retain recovery, and acknowledged Paste retires it', async ({ page }) => {
  await setup(page)
  await copySessionAlpha(page)
  const cached = await characterSessionRaw(page), original = await characterLibraryRaw(page)
  const prompt = page.locator('dialog.character-action-dialog[open]')
  await dispatchPasteSave(page)
  await prompt.getByRole('button', { name: t('en', 'workbenchTitle.cancel'), exact: true }).click()
  expect(await characterSessionRaw(page)).toBe(cached)
  expect(await characterLibraryRaw(page)).toBe(original)
  await page.evaluate(() => { window.characterSessionFixture.denyLibraryWrite = true })
  await dispatchPasteSave(page)
  await prompt.getByRole('button', { name: t('en', 'characters.discard'), exact: true }).click()
  await expect(page.locator('#character-status')).toHaveText(t('en', 'characters.storageFailed'))
  await expect(page.locator('#character-save')).toBeVisible()
  expect(await characterSessionRaw(page)).toBe(cached)
  expect(await characterLibraryRaw(page)).toBe(original)
  await reloadCharacterDocument(page)
  await expect(page.locator('#character-status')).toHaveText(t('en', 'characters.sessionRestored'))
  await dispatchPasteSave(page)
  await prompt.getByRole('button', { name: t('en', 'characters.discard'), exact: true }).click()
  await expect(page.locator('#character-status')).toHaveText(t('en', 'characters.pasted', { name: 'Alpha · 副本' }))
  await expect(page.locator('#character-save')).toHaveCount(0)
  expect(await characterSessionRaw(page)).toBe('null')
  const saved = JSON.parse((await characterLibraryRaw(page))!)
  expect(saved.characters[2]).toMatchObject({ folder: 'fixture-folder', profile: pasteSavePayload.profile })
  expect(saved.characters.slice(0, 2)).toEqual(sessionDraftLibrary.characters)
})

test('New here keeps its captured folder when the document reloads', async ({ page }) => {
  await setup(page)
  await page.locator('[data-folder-id="fixture-folder"] > summary').click({ button: 'right' })
  await page.getByRole('menuitem', { name: t('en', 'characters.newHere'), exact: true }).click()
  const prompt = page.locator('dialog.character-action-dialog[open]')
  await prompt.getByRole('textbox').fill('Fixture folder draft')
  await prompt.getByRole('button', { name: t('en', 'characters.create'), exact: true }).click()
  await expect(page.locator('#character-save')).toBeVisible()
  const cached = await savedSession(page), original = await characterLibraryRaw(page)
  expect(cached.draft).toMatchObject({ folder: 'fixture-folder', profile: { defaultLevel: 0, levels: {} } })
  await reloadCharacterDocument(page)
  await expect(page.locator('#character-status')).toHaveText(t('en', 'characters.sessionRestored'))
  expect(await characterLibraryRaw(page)).toBe(original)
  await page.locator('#character-save').click()
  await expect(page.locator('#character-status')).toHaveText(t('en', 'characters.saved'))
  expect(JSON.parse((await characterLibraryRaw(page))!).characters).toEqual([...sessionDraftLibrary.characters, cached.draft])
})

test('reverted skill edits retire recovery on reload before a later rename', async ({ page }) => {
  await setup(page)
  const original = await characterLibraryRaw(page)
  await page.locator('[data-id="session-alpha"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: t('en', 'characters.edit'), exact: true }).click()
  await page.locator('#skill-search').fill('3300')
  await level(page, 3300, 4).click()
  await level(page, 3300, 3).click()
  await expect(level(page, 3300, 3)).toHaveAttribute('aria-pressed', 'true')
  const reverted = await savedSession(page)
  expect(reverted.draft).toEqual(reverted.original)
  await reloadCharacterDocument(page)
  await expect(page.locator('#character-save')).toHaveCount(0)
  expect(await characterSessionRaw(page)).toBe('null')
  expect(await characterLibraryRaw(page)).toBe(original)
  await page.locator('[data-id="session-alpha"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: t('en', 'characters.rename'), exact: true }).click()
  const prompt = page.locator('dialog.character-action-dialog[open]')
  await prompt.getByRole('textbox').fill('Renamed synthetic Alpha')
  await prompt.getByRole('button', { name: t('en', 'characters.save'), exact: true }).click()
  await reloadCharacterDocument(page)
  await expect(page.locator('#character-session-error')).toHaveCount(0)
  await expect(page.locator('[data-id="session-alpha"]')).toContainText('Renamed synthetic Alpha')
  await copySessionAlpha(page)
  await page.locator('#character-save').click()
  await expect(page.locator('#character-status')).toHaveText(t('en', 'characters.saved'))
})

for (const theme of ['dark', 'light']) test(`${theme}: copy/edit document restoration, dirty Cancel, explicit Save and confirmed Discard`, async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await setup(page, 'none', theme)
  await exerciseCharacterSessionDraft(page)
  expect(errors).toEqual([])
})

test('failed explicit Save keeps the current session draft and originals; later explicit Save retires recovery', async ({ page }) => {
  await setup(page)
  await copySessionAlpha(page)
  const cached = await characterSessionRaw(page), original = await characterLibraryRaw(page)
  await page.evaluate(() => { window.characterSessionFixture.denyLibraryWrite = true })
  await page.locator('#character-save').click()
  await expect(page.locator('#character-status')).toHaveText(t('en', 'characters.storageFailed'))
  expect(await characterSessionRaw(page)).toBe(cached)
  expect(await characterLibraryRaw(page)).toBe(original)
  await reloadCharacterDocument(page)
  await expect(page.locator('#character-status')).toHaveText(t('en', 'characters.sessionRestored'))
  expect(await characterSessionRaw(page)).toBe(cached)
  expect(await characterLibraryRaw(page)).toBe(original)
  await page.locator('#character-save').click()
  await expect(page.locator('#character-status')).toHaveText(t('en', 'characters.saved'))
  expect(await characterSessionRaw(page)).toBe('null')
})

test('a valid saved-library replacement after restoration cannot be overwritten or retire recovery', async ({ page }) => {
  await setup(page)
  await copySessionAlpha(page)
  const cached = await characterSessionRaw(page)
  const replacement = await page.evaluate(key => {
    const value = JSON.parse(localStorage.getItem(key)!)
    value.characters[0].name = 'Changed by another saved-library owner'
    const raw = JSON.stringify(value)
    localStorage.setItem(key, raw)
    return raw
  }, CHARACTER_KEY)
  await page.locator('#character-save').click()
  await expect(page.locator('#character-status')).toHaveText(t('en', 'characters.storageFailed'))
  await expect(page.locator('#character-save')).toBeVisible()
  expect(await characterSessionRaw(page)).toBe(cached)
  expect(await characterLibraryRaw(page)).toBe(replacement)
})

for (const failure of ['session-corrupt', 'session-read', 'session-stale'] as const) test(`${failure}: no restoration, overwrite or retirement; saved library unchanged`, async ({ page }) => {
  await setup(page, failure)
  await expect(page.locator('#character-session-error')).toHaveText(t('en', 'characters.sessionFailed'))
  await expect(page.locator('#character-save')).toHaveCount(0)
  const before = await page.evaluate(() => ({ session: window.characterSessionFixture.sessionRaw(), library: window.characterSessionFixture.libraryRaw() }))
  await copySessionAlpha(page)
  await expect(page.locator('#character-session-error')).toBeVisible()
  await page.locator('#character-save').click()
  await expect(page.locator('#character-save')).toBeVisible()
  await page.getByRole('link', { name: t('en', 'shell.library'), exact: true }).click()
  await page.locator('dialog.character-action-dialog[open]').getByRole('button', { name: t('en', 'characters.discard'), exact: true }).click()
  await expect(page.locator('#characters-page')).toBeVisible()
  expect(await page.evaluate(() => ({ session: window.characterSessionFixture.sessionRaw(), library: window.characterSessionFixture.libraryRaw() }))).toEqual(before)
})

for (const failure of ['library-corrupt', 'library-read'] as const) test(`${failure}: session cannot restore or bypass the failed saved-library read`, async ({ page }) => {
  await setup(page, failure)
  await expect(page.locator('#character-storage-error')).toBeVisible()
  await expect(page.locator('#character-save')).toHaveCount(0)
  expect(await page.evaluate(() => window.characterSessionFixture.sessionReads)).toBe(0)
  const before = await page.evaluate(() => ({ library: window.characterSessionFixture.libraryRaw(), session: window.characterSessionFixture.sessionRaw() }))
  await page.locator('#character-add').click()
  await page.getByRole('menuitem', { name: t('en', 'characters.newCustom'), exact: true }).click()
  const prompt = page.locator('dialog.character-action-dialog[open]')
  await prompt.getByRole('textbox').fill('Synthetic unsaved')
  await prompt.getByRole('button', { name: t('en', 'characters.create'), exact: true }).click()
  await page.locator('#character-save').click()
  await expect(page.locator('#character-status')).toHaveText(t('en', 'characters.storageFailed'))
  await page.getByRole('link', { name: t('en', 'shell.library'), exact: true }).click()
  await page.locator('dialog.character-action-dialog[open]').getByRole('button', { name: t('en', 'characters.discard'), exact: true }).click()
  await expect(page.locator('#characters-page')).toBeVisible()
  expect(await page.evaluate(() => window.characterSessionFixture.sessionReads)).toBe(0)
  expect(await page.evaluate(() => ({ library: window.characterSessionFixture.libraryRaw(), session: window.characterSessionFixture.sessionRaw() }))).toEqual(before)
})

test('session write failure keeps current edits and last recovery bytes distinct until a later successful update', async ({ page }) => {
  await setup(page, 'session-write')
  await expect(page.locator('#character-status')).toHaveText(t('en', 'characters.sessionRestored'))
  const cached = await characterSessionRaw(page), library = await characterLibraryRaw(page)
  await page.locator('#skill-search').fill('3300')
  await level(page, 3300, 4).click()
  await expect(level(page, 3300, 4)).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('#character-session-error')).toBeVisible()
  expect(await characterSessionRaw(page)).toBe(cached)
  expect(await characterLibraryRaw(page)).toBe(library)
  await page.evaluate(() => { window.characterSessionFixture.denySessionWrite = false })
  await level(page, 3300, 2).click()
  await expect(page.locator('#character-session-error')).toHaveCount(0)
  expect((await savedSession(page)).draft.profile).toEqual({ defaultLevel: 0, levels: { 3300: 2 } })
  expect(await characterLibraryRaw(page)).toBe(library)
})

test('failed session retirement blocks Discard and Save; later successful retirement never resurrects the copy', async ({ page }) => {
  await setup(page)
  await copySessionAlpha(page)
  const copy = await savedSession(page), cached = await characterSessionRaw(page), original = await characterLibraryRaw(page)
  await page.evaluate(() => { window.characterSessionFixture.denyRetirement = true })
  await page.getByRole('link', { name: t('en', 'shell.library'), exact: true }).click()
  await page.locator('dialog.character-action-dialog[open]').getByRole('button', { name: t('en', 'characters.discard'), exact: true }).click()
  await expect(page.locator('#characters-page')).toBeVisible()
  await expect(page.locator('#character-save')).toBeVisible()
  await expect(page.locator('#character-session-error')).toBeVisible()
  expect(await characterSessionRaw(page)).toBe(cached)
  await page.locator('#character-save').click()
  await expect(page.locator('#character-save')).toBeVisible()
  expect(await characterLibraryRaw(page)).toBe(original)
  expect(await characterSessionRaw(page)).toBe(cached)
  await page.evaluate(() => { window.characterSessionFixture.denyRetirement = false })
  await page.locator('#character-save').click()
  await expect(page.locator('#character-status')).toHaveText(t('en', 'characters.saved'))
  expect(await characterSessionRaw(page)).toBe('null')
  await reloadCharacterDocument(page)
  await expect(page.locator('#character-save')).toHaveCount(0)
  await expect(page.locator(`[data-id="${copy.draft.id}"]`)).toBeVisible()
})

test('no-op Save after an older cached edit cannot revive that edit when session retirement is denied', async ({ page }) => {
  await setup(page)
  await page.locator('[data-id="session-alpha"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: t('en', 'characters.edit'), exact: true }).click()
  await page.locator('#skill-search').fill('3300')
  await level(page, 3300, 4).click()
  const oldCache = await characterSessionRaw(page), original = await characterLibraryRaw(page)
  await page.evaluate(() => { window.characterSessionFixture.denySessionWrite = true; window.characterSessionFixture.denyRetirement = true })
  await level(page, 3300, 3).click()
  await expect(level(page, 3300, 4)).toHaveAttribute('aria-pressed', 'false')
  expect(await characterSessionRaw(page)).toBe(oldCache)
  await page.locator('#character-save').click()
  await expect(page.locator('#character-save')).toBeVisible()
  await expect(page.locator('#character-session-error')).toBeVisible()
  expect(await characterLibraryRaw(page)).toBe(original)
  await page.evaluate(() => { window.characterSessionFixture.denySessionWrite = false; window.characterSessionFixture.denyRetirement = false })
  await page.locator('#character-save').click()
  await expect(page.locator('#character-status')).toHaveText(t('en', 'characters.saved'))
  expect(await characterSessionRaw(page)).toBe('null')
  await reloadCharacterDocument(page)
  await expect(page.locator('#character-save')).toHaveCount(0)
  await page.locator('[data-id="session-alpha"]').click()
  await page.locator('#skill-search').fill('3300')
  await expect(level(page, 3300, 3)).toHaveAttribute('aria-pressed', 'true')
  await expect(level(page, 3300, 4)).toHaveAttribute('aria-pressed', 'false')
})
