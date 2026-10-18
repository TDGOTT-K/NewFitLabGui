import { _electron, expect, test } from '@playwright/test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { catalogs } from '../../src/lib/i18n/keyed/messages'
import { languages, type Language } from '../../src/lib/i18n/languages'
import fixture from '../../reference/fixture.json' with { type: 'json' }
import type { PersonalFit } from '../../src/lib/library/personal.svelte'

test.beforeEach(({}, info) => { test.skip(info.project.name !== 'new', 'GUI interaction only') })

const first: PersonalFit = { id: 'personal-12345678-1234-1234-1234-123456789abc', name: 'Synthetic {name} $&',
  notes: '', tags: [], characterName: 'Synthetic pilot', request: { schemaVersion: 'fit-eval-v1',
    hullTypeId: fixture.fits[0]!.shipId, modules: [], drones: [], cargo: null, implants: [], boosters: [], skills: { defaultLevel: 0, levels: {} } } }

for (const locale of Object.keys(languages) as Language[]) for (const theme of ['dark', 'light']) {
  test(`draft guard ${locale}/${theme}: same-record cancel, save, failed save and opaque retained state`, async ({ page }, info) => {
    await page.addInitScript(({ first, locale, theme }) => {
      localStorage.setItem('fitlab-language', locale); localStorage.setItem('fitlab.theme', theme)
      let library = { version: 1 as const, fits: [first], selectedId: first.id }
      const harness = window as unknown as { draftSaves: number; rejectDraftSave: boolean }
      harness.draftSaves = 0; harness.rejectDraftSave = false
      window.fitlabPersonalFits = {
        list: async () => ({ ok: true, library: structuredClone(library) }),
        save: async fit => {
          harness.draftSaves++
          if (harness.rejectDraftSave) return { ok: false, code: 'LIBRARY_IO' }
          library = { version: 1, fits: [structuredClone(fit)], selectedId: fit.id }
          return { ok: true, library: structuredClone(library) }
        },
        select: async id => { library.selectedId = id; return { ok: true, library: structuredClone(library) } },
        delete: async () => ({ ok: false, code: 'LIBRARY_NOT_FOUND' }),
      }
    }, { first, locale, theme })
    await page.goto('/#library')
    await expect(page.locator('#editor-page h1')).toHaveText(first.name)
    const copy = catalogs[locale]
    await page.locator('#rename-fit').click()
    await page.locator('.fit-name-input').fill('Unsaved <b>{name} $&</b>')
    await page.locator('.fit-name-input').press('Enter')
    await page.locator('#fit-library').click()
    await page.locator(`[data-fit-id="${first.id}"]`).click()
    const dialog = page.locator('#draft-transition-dialog')
    await expect(dialog).toBeVisible()
    await expect(page).toHaveURL(/#library$/)
    await expect(dialog.getByRole('button', { name: copy['draftGuard.cancel'], exact: true })).toBeFocused()
    const before = await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
      const libraryPath = '/src/lib/library/personal.svelte.ts', { personalLibrary } = await import(/* @vite-ignore */ libraryPath)
      return JSON.stringify({ snapshot: workbench.snapshot(), past: workbench.past, future: workbench.future,
        selectedId: personalLibrary.selectedId, fits: personalLibrary.fits,
        saves: (window as unknown as { draftSaves: number }).draftSaves })
    })
    const bounds = await dialog.evaluate(root => {
      const failures: string[] = [], parent = root.getBoundingClientRect()
      for (const element of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
        if (!(element instanceof HTMLElement) || !element.checkVisibility({ checkVisibilityCSS: true })) continue
        const rect = element.getBoundingClientRect(), style = getComputedStyle(element)
        if (rect.left < 0 || rect.right > innerWidth || rect.left < parent.left || rect.right > parent.right || element.scrollWidth > element.clientWidth) failures.push(element.id || element.tagName)
        if (element.textContent?.trim() && (['hidden', 'clip'].includes(style.overflowX) || style.textOverflow === 'ellipsis')) failures.push('masked')
        for (const child of element.childNodes) if (child.nodeType === Node.TEXT_NODE && child.textContent?.trim()) {
          const range = document.createRange(); range.selectNodeContents(child)
          for (const text of range.getClientRects()) if (text.left < rect.left || text.right > rect.right) failures.push('text')
        }
      }
      return failures
    })
    expect(bounds).toEqual([])
    const shot = info.outputPath(`settings-draft-guard-${locale}-${theme}.png`)
    await page.screenshot({ path: shot }); await info.attach('draft guard', { path: shot, contentType: 'image/png' })
    const alternate = locale === 'en' ? 'ja' : 'en'
    await page.evaluate(async locale => {
      const path = '/src/lib/settings/language.svelte.ts', { language } = await import(/* @vite-ignore */ path)
      language.set(locale)
    }, alternate)
    await expect(dialog.locator('h2')).toHaveText(catalogs[alternate]['draftGuard.title'])
    await expect(dialog.locator('#draft-transition-description')).toContainText('Unsaved <b>{name} $&</b>')
    await page.evaluate(async locale => {
      const path = '/src/lib/settings/language.svelte.ts', { language } = await import(/* @vite-ignore */ path)
      language.set(locale)
    }, locale)
    await expect(dialog.locator('h2')).toHaveText(copy['draftGuard.title'])
    await page.keyboard.press('Escape')
    expect(await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
      const libraryPath = '/src/lib/library/personal.svelte.ts', { personalLibrary } = await import(/* @vite-ignore */ libraryPath)
      return JSON.stringify({ snapshot: workbench.snapshot(), past: workbench.past, future: workbench.future,
        selectedId: personalLibrary.selectedId, fits: personalLibrary.fits,
        saves: (window as unknown as { draftSaves: number }).draftSaves })
    })).toBe(before)
    await page.locator(`[data-fit-id="${first.id}"]`).click()
    await page.evaluate(() => { (window as unknown as { rejectDraftSave: boolean }).rejectDraftSave = true })
    await dialog.getByRole('button', { name: copy['draftGuard.save'], exact: true }).click()
    await expect(dialog.getByRole('alert')).toBeVisible()
    await expect(page).toHaveURL(/#library$/)
    const failedShot = info.outputPath(`settings-draft-guard-${locale}-${theme}-save-failed.png`)
    await page.screenshot({ path: failedShot }); await info.attach('draft guard save failed', { path: failedShot, contentType: 'image/png' })
    await page.evaluate(() => { (window as unknown as { rejectDraftSave: boolean }).rejectDraftSave = false })
    await dialog.getByRole('button', { name: copy['draftGuard.save'], exact: true }).click()
    await expect(page).toHaveURL(/#fitting$/)
    await expect(page.locator('#editor-page h1')).toHaveText('Unsaved <b>{name} $&</b>')
    expect(await page.evaluate(() => (window as unknown as { draftSaves: number }).draftSaves)).toBe(2)
  })

  test(`draft guard ${locale}/${theme}: metadata-only browser cannot save a full draft`, async ({ page }, info) => {
    await page.addInitScript(({ locale, theme }) => {
      localStorage.setItem('fitlab-language', locale); localStorage.setItem('fitlab.theme', theme)
    }, { locale, theme })
    await page.goto('/#fitting')
    await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
      await workbench.newPersonal(587, 'Synthetic browser {name} $&')
      void workbench.requestQuit()
    })
    const dialog = page.locator('#draft-transition-dialog'), copy = catalogs[locale]
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('#draft-save-unavailable')).toHaveText(copy['draftGuard.saveUnavailable'])
    await expect(dialog.locator('[data-draft-choice="save"]')).toBeDisabled()
    await expect(dialog.locator('[data-draft-choice="cancel"]')).toBeEnabled()
    await expect(dialog.locator('[data-draft-choice="discard"]')).toBeEnabled()
    expect(await dialog.evaluate(root => [root, ...root.querySelectorAll<HTMLElement>('*')].filter(element =>
      element instanceof HTMLElement && element.checkVisibility({ checkVisibilityCSS: true }) &&
      (element.scrollWidth > element.clientWidth || element.getBoundingClientRect().left < 0 || element.getBoundingClientRect().right > innerWidth)
    ).map(element => element.tagName))).toEqual([])
    const shot = info.outputPath(`settings-draft-guard-${locale}-${theme}-save-unavailable.png`)
    await page.screenshot({ path: shot }); await info.attach('draft guard save unavailable', { path: shot, contentType: 'image/png' })
    await dialog.locator('[data-draft-choice="cancel"]').click()
    expect(await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
      return { name: workbench.fit.name, dirty: workbench.dirty, quitApproved: workbench.quitApproved }
    })).toEqual({ name: 'Synthetic browser {name} $&', dirty: true, quitApproved: false })
  })
}

for (const action of ['window-close', 'app-quit'] as const) for (const choice of ['cancel', 'discard', 'save'] as const) {
  test(`real Electron ${action}: draft ${choice} before close, synthetic disk/restart proof`, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'newfitlab-draft-quit-'))
    const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined))
    delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_ENGINE_DLL; delete env.FITLAB_MARKET_CONSENT
    env.FITLAB_DEV_URL = 'http://127.0.0.1:5310'; env.FITLAB_GUI_DATA_ROOT = directory
    env.FITLAB_ENGINE_EXECUTABLE = '__unavailable_draft_guard_engine__'
    let app = await _electron.launch({ args: ['.'], env })
    try {
      let page = await app.firstWindow()
      await page.waitForLoadState('domcontentloaded')
      expect(await page.evaluate(first => window.fitlabPersonalFits!.save(first), first)).toMatchObject({ ok: true })
      await page.reload(); await expect(page.locator('#editor-page h1')).toHaveText(first.name)
      await page.locator('#rename-fit').click(); await page.locator('.fit-name-input').fill('Quit synthetic edited')
      await page.locator('.fit-name-input').press('Enter')
      if (action === 'window-close') await page.locator('.window-close').click()
      else await app.evaluate(({ app }) => { app.quit() })
      await expect(page.locator('#draft-transition-dialog')).toBeVisible()
      if (choice === 'cancel') {
        await page.locator('[data-draft-choice="cancel"]').click()
        await expect(page.locator('#editor-page h1')).toHaveText('Quit synthetic edited')
        expect(JSON.parse(await readFile(join(directory, 'newfitlab-gui', 'personal-fits.v1.json'), 'utf8')).fits[0]).toEqual(first)
        await page.locator('#save-fit').click(); await expect(page.locator('#save')).toHaveText(catalogs['zh-CN']['personal.saved'])
        await app.close()
      } else {
        const closed = app.waitForEvent('close')
        await page.locator(`[data-draft-choice="${choice}"]`).click(); await closed
      }
      app = await _electron.launch({ args: ['.'], env }); page = await app.firstWindow()
      await expect(page.locator('#editor-page h1')).toHaveText(choice === 'discard' ? first.name : 'Quit synthetic edited')
      const disk = JSON.parse(await readFile(join(directory, 'newfitlab-gui', 'personal-fits.v1.json'), 'utf8'))
      expect(disk.fits[0]).toEqual({ ...first, name: choice === 'discard' ? first.name : 'Quit synthetic edited' })
    } finally { await app.close(); await rm(directory, { recursive: true, force: true }) }
  })
}
