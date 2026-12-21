import { expect, test, type Page } from '@playwright/test'
import fixture from '../../reference/fixture.json' with { type: 'json' }
import { languages, type Language } from '../../src/lib/i18n/languages'
import { t } from '../../src/lib/i18n/keyed/messages'

const records = ['Alpha', 'Beta'].map((name, index) => ({
  id: 'personal-12345678-1234-1234-1234-123456789ab' + index, name: 'Synthetic ' + name,
  characterName: '', notes: '', tags: ['Owned'],
  request: { schemaVersion: 'fit-eval-v1', hullTypeId: fixture.fits[0]!.shipId, modules: [], drones: [],
    implants: [], boosters: [], cargo: null, skills: { defaultLevel: 0, levels: {} } },
}))
type Answer = 'empty' | 'first' | 'second' | 'error' | 'reject'
type Harness = { reads: number; writes: string[]; finish: (answer: Answer) => void }

test.beforeEach(({}, info) => { test.skip(info.project.name !== 'new', 'Synthetic renderer bridge only') })

async function start(page: Page, theme = 'dark') {
  await page.addInitScript(({ records, theme }) => {
    localStorage.setItem('fitlab.theme', theme)
    const h = window as unknown as Harness
    h.reads = 0
    h.writes = []
    const reply = (selectedId: string | null) => ({ ok: true, library: {
      version: 1, selectedId, fits: selectedId ? structuredClone(records) : [],
    } })
    const unexpected = (action: string) => async () => {
      h.writes.push(action)
      return { ok: false, code: 'LIBRARY_IO' }
    }
    Object.assign(window, { fitlabPersonalFits: {
      list: () => new Promise((resolve, reject) => {
        h.reads++
        h.finish = answer => {
          if (answer === 'reject') reject(new Error('not for display'))
          else if (answer === 'error') resolve({ ok: false, code: 'LIBRARY_IO' })
          else resolve(reply(answer === 'empty' ? null : records[answer === 'first' ? 0 : 1]!.id))
        }
      }),
      select: async (id: string) => { h.writes.push('select:' + id); return reply(id) },
      save: unexpected('save'), rename: unexpected('rename'), notes: unexpected('notes'), delete: unexpected('delete'),
    } })
  }, { records, theme })
  await page.route('https://images.evetech.net/**', route => route.abort())
  await page.goto('/#library')
  await expect(page.locator('#library-list')).toHaveAttribute('aria-busy', 'true')
  await expect(page.locator('.library-row')).toHaveCount(1)
}

const finish = (page: Page, answer: Answer) =>
  page.evaluate(value => (window as unknown as Harness).finish(value), answer)
const calls = (page: Page) => page.evaluate(() => {
  const { reads, writes } = window as unknown as Harness
  return { reads, writes }
})

async function returnFromCharacters(page: Page) {
  const navigation = page.locator('header nav').first()
  await navigation.locator('a[href="#characters"]').press('Enter')
  await expect(page.locator('#library-page')).toBeHidden()
  await navigation.locator('a[href="#library"]').press('Enter')
  await expect(page.locator('#library-page')).toBeVisible()
}

async function locale(page: Page, value: Language) {
  await page.evaluate(async value => {
    const path = '/src/lib/settings/language.svelte.ts'
    const { language } = await import(/* @vite-ignore */ path)
    language.set(value)
  }, value)
  await expect(page.locator('html')).toHaveAttribute('lang', value)
}

for (const theme of ['dark', 'light']) {
  test(`pending and failed counts, keyboard re-entry and read-only recovery in seven languages · ${theme}`, async ({ page }) => {
    await start(page, theme)
    const search = page.locator('#library-search'), count = page.locator('#library-count')
    const alert = page.locator('#library-page [role="alert"]')
    expect(await page.locator('html').evaluate(el => el.classList.contains('light'))).toBe(theme === 'light')
    await expect(page.locator('#library-nav')).toHaveCSS('width', '260px')
    await expect(page.locator('.library-row img')).toHaveCSS('width', '56px')
    await expect(count).toHaveAttribute('role', 'status')
    await expect(count).toHaveCSS('font-size', '12px')
    await expect(count).toHaveText(t('zh-CN', 'library.knownFitCount', { visible: 1, count: 1 }))
    await search.fill(records[0]!.name)
    const locales = Object.keys(languages) as Language[]
    for (const lang of locales) {
      await locale(page, lang)
      await expect(page.locator('#library-list [role="status"]')).toHaveText(t(lang, 'library.loading'))
      await expect(count).toHaveText(t(lang, 'library.knownFitCount', { visible: 0, count: 1 }))
    }
    await finish(page, 'error')
    await expect(page.locator('#library-list')).toHaveAttribute('aria-busy', 'false')
    for (const lang of locales) {
      await locale(page, lang)
      await expect(alert).toHaveText(t(lang, 'personal.failure', { code: 'LIBRARY_IO' }))
      await expect(count).toHaveText(t(lang, 'library.knownFitCount', { visible: 0, count: 1 }))
      await expect(page.locator('#library-list')).not.toContainText(t(lang, 'library.noMatches'))
    }
    await expect(search).toBeFocused()
    expect(await calls(page)).toEqual({ reads: 1, writes: [] })
    await returnFromCharacters(page)
    await expect(page.locator('#library-list')).toHaveAttribute('aria-busy', 'true')
    await expect(alert).toHaveCount(0)
    await expect(search).toHaveValue(records[0]!.name)
    await search.focus()
    await finish(page, 'second')
    await expect(page.locator('.library-row')).toHaveCount(1)
    await expect(page.locator('.library-row')).toContainText(records[0]!.name)
    await expect(search).toBeFocused()
    for (const lang of locales) {
      await locale(page, lang)
      await expect(count).toHaveText(t(lang, 'library.fitCount', { visible: 1, count: 3 }))
    }
    await search.press('Escape')
    await expect(page.locator('.library-row')).toHaveCount(3)
    await returnFromCharacters(page)
    await expect(page.locator('#library-list')).toHaveAttribute('aria-busy', 'false')
    expect(await calls(page)).toEqual({ reads: 2, writes: [] })
  })
}

for (const retired of ['reject', 'first'] as const) test(`retired ${retired} reply cannot affect re-entry; only accepted empty shows no matches`, async ({ page }) => {
  await start(page)
  const search = page.locator('#library-search')
  await search.fill('Synthetic')
  await returnFromCharacters(page)
  await search.focus()
  expect(await calls(page)).toEqual({ reads: 1, writes: [] })
  await finish(page, retired)
  await expect.poll(() => calls(page)).toEqual({ reads: 2, writes: [] })
  await expect(page.locator('#library-page [role="alert"]')).toHaveCount(0)
  await expect(page.locator('#library-list [role="status"]')).toHaveText('正在读取装配库…')
  await finish(page, 'empty')
  await expect(page.locator('.library-empty')).toHaveText(t('zh-CN', 'library.noMatches'))
  await expect(page.locator('#library-count')).toHaveText(t('zh-CN', 'library.fitCount', { visible: 0, count: 1 }))
  await expect(search).toBeFocused()
  await search.press('Escape')
  await expect(page.locator('.library-row')).toHaveCount(1)
  expect(await calls(page)).toEqual({ reads: 2, writes: [] })
})

const editorState = (page: Page) => page.evaluate(async () => {
  const path = '/src/lib/workbench/store.svelte.ts'
  const { workbench } = await import(/* @vite-ignore */ path)
  return JSON.stringify({ fit: workbench.snapshot(), revision: workbench.revision, owner: workbench.viewOwner,
    dirty: workbench.dirty, past: workbench.past, future: workbench.future, inputVersion: workbench.computation.inputVersion })
})

test('fitting return keeps the draft, selection and history through a rejected refresh and recovery', async ({ page }) => {
  await start(page)
  await finish(page, 'first')
  await expect(page.locator('#editor-page h1')).toHaveText(records[0]!.name)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    for (const notes of ['Draft retained', 'Redo me']) {
      workbench.edit({ ...workbench.fit, notes }, { key: 'workbenchTitle.notesChanged', params: {} })
    }
    workbench.undo()
  })
  await page.locator('#fit-library').click()
  const before = await editorState(page)
  const row = page.locator(`[data-fit-id="${records[0]!.id}"]`)
  await expect(row).toContainText('Draft retained')
  await expect(page.locator('#library-list')).toHaveAttribute('aria-busy', 'true')
  await expect(page.locator('.library-row')).toHaveCount(3)
  await page.locator('.add-filter-tag').press('Enter')
  await page.locator('.library-tag-choices button').filter({ hasText: 'Owned' }).press('Enter')
  await expect(page.locator('.library-row')).toHaveCount(2)
  await row.focus()
  await finish(page, 'reject')
  await expect(page.locator('#library-page [role="alert"]')).toHaveText(t('zh-CN', 'personal.failure', { code: 'LIBRARY_IPC' }))
  await expect(page.locator('#library-count')).toHaveText(t('zh-CN', 'library.knownFitCount', { visible: 2, count: 3 }))
  await expect(row).toBeFocused()
  await returnFromCharacters(page)
  await expect(page.locator('#library-list')).toHaveAttribute('aria-busy', 'true')
  await row.focus()
  await finish(page, 'second')
  await expect(page.locator('#library-count')).toHaveText(t('zh-CN', 'library.fitCount', { visible: 2, count: 3 }))
  await expect(page.locator('#library-page [role="alert"]')).toHaveCount(0)
  await expect(row).toBeFocused()
  await expect(row).toContainText('Draft retained')
  await expect(page.locator('.filter-tag')).toContainText('Owned')
  expect(await editorState(page)).toBe(before)
  expect(await calls(page)).toEqual({ reads: 3, writes: ['select:' + records[0]!.id] })
})
