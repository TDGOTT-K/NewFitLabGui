import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { catalogs, t } from '../../src/lib/i18n/keyed/messages'
import { languages, type Language } from '../../src/lib/i18n/languages'
import fixture from '../../reference/fixture.json' with { type: 'json' }
import codes from '../../src/lib/share/fixtures.json' with { type: 'json' }
import { CHARACTER_KEY } from '../../src/lib/characters/model'

async function setLocale(page: Page, locale: Language) {
  await page.evaluate(async locale => {
    const path = '/src/lib/settings/language.svelte.ts'
    const { language } = await import(/* @vite-ignore */ path)
    language.set(locale)
  }, locale)
  await expect(page.locator('html')).toHaveAttribute('lang', locale)
}
async function state(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const storage = { ...localStorage }; delete storage['fitlab-language']
    return JSON.stringify({ snapshot: workbench.snapshot(), input: workbench.input,
      past: workbench.past, future: workbench.future, message: workbench.message, save: workbench.saveLabel, storage })
  })
}
async function noOverflow(root: Locator) {
  const failures = await root.evaluate(root => {
    const bounds = root.getBoundingClientRect(), failures: string[] = []
    for (const element of [root, ...root.querySelectorAll('*')]) {
      if (!(element instanceof HTMLElement) || !element.checkVisibility({ checkVisibilityCSS: true })) continue
      const rect = element.getBoundingClientRect(), style = getComputedStyle(element)
      if (element.clientWidth > 0 && element.scrollWidth > element.clientWidth) failures.push('scroll: ' + (element.id || element.className))
      if (rect.left < bounds.left || rect.right > bounds.right) failures.push('bounds: ' + (element.id || element.className))
      for (const child of element.childNodes) {
        if (child.nodeType !== Node.TEXT_NODE || !child.textContent?.trim()) continue
        const range = document.createRange(); range.selectNodeContents(child)
        for (const text of range.getClientRects()) {
          if (text.left < rect.left || text.right > rect.right || text.left < bounds.left || text.right > bounds.right) failures.push('text: ' + child.textContent.trim())
        }
      }
      if (element instanceof HTMLInputElement) {
        const context = document.createElement('canvas').getContext('2d')!; context.font = style.font
        const width = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
        if (context.measureText(element.value || element.placeholder).width > width) failures.push('input: ' + element.className)
      }
    }
    return failures
  })
  expect(failures, 'zero horizontal text/control overflow; no slack, clipping or ellipsis masking').toEqual([])
}
async function review(page: Page, root: Locator, info: TestInfo, name: string) {
  await noOverflow(root)
  await root.evaluate(root => { root.scrollTop = 0 })
  const path = info.outputPath('settings-workbench-title-' + name + '.png')
  await page.screenshot({ path }); await info.attach(name, { path, contentType: 'image/png' })
  if (await root.evaluate(root => {
    if (root.scrollHeight <= root.clientHeight) return false
    root.scrollTop = root.scrollHeight; return true
  })) {
    const bottom = info.outputPath('settings-workbench-title-' + name + '-bottom.png')
    await page.screenshot({ path: bottom }); await info.attach(name + '-bottom', { path: bottom, contentType: 'image/png' })
  }
}

for (const theme of ['dark', 'light'] as const) {
  test('resized fitting notes scroll inside the form · ' + theme, async ({ page }, info) => {
    test.skip(info.project.name !== 'new')
    await page.addInitScript(theme => {
      localStorage.setItem('fitlab.theme', theme)
      localStorage.setItem('fitlab-language', 'de')
    }, theme)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/#fitting')
    const opener = page.locator('#edit-fit-notes')
    await expect(opener).toBeVisible()
    const before = await state(page)
    await opener.click()
    const dialog = page.locator('.notes-dialog[open]'), body = dialog.locator('#fit-notes-form')
    const textarea = body.locator('textarea')
    await expect(textarea).toBeFocused()
    await expect(textarea).toHaveAttribute('maxlength', '4000')
    await expect(textarea).toHaveCSS('resize', 'vertical')
    await expect(body).toHaveCSS('padding', '16px')
    await expect(body).toHaveCSS('overflow-y', 'auto')
    await expect(body).toHaveCSS('scrollbar-width', 'thin')
    const notes = 'Notes <b>{literal}</b> $&\n'.repeat(160).slice(0, 4000)
    await textarea.fill(notes)
    // Set the resized height directly, independent of platform resize-handle geometry.
    await textarea.evaluate(element => { element.style.height = '100vh' })
    for (const height of [900, 480]) {
      if (height === 480) await page.setViewportSize({ width: 1024, height }) // Browser only.
      await expect(body).toHaveCSS('max-height', height * 0.65 + 'px')
      await expect(dialog).toHaveCSS('max-height', height * 0.85 + 'px')
      await expect(textarea).toHaveValue(notes)
      await noOverflow(dialog)
      await review(page, body, info, theme + '-notes-body-' + height)
      // review() scrolls its root to the end. The form itself must expose both actions.
      const bounds = await body.evaluate(form => {
        const rect = form.getBoundingClientRect()
        return {
          height: rect.height, scrolled: form.scrollTop > 0,
          inset: form.querySelector('textarea')!.getBoundingClientRect().left - rect.left,
          actions: [...form.querySelectorAll('button')].map(button => {
            const box = button.getBoundingClientRect()
            return box.top >= rect.top && box.bottom <= rect.bottom
          }),
        }
      })
      expect(bounds).toEqual({ height: height * 0.65, scrolled: true, inset: 16, actions: [true, true] })
    }
    await body.getByRole('button', { name: t('de', 'workbenchTitle.cancel'), exact: true }).click()
    await expect(opener).toBeFocused()
    expect(await state(page)).toBe(before)
  })
}

for (const locale of Object.keys(languages) as Language[]) for (const theme of ['dark', 'light'] as const) {
  test('workbench title ' + locale + '/' + theme + ': copy, retained state, editing and strict overflow', async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Review evidence, never frozen references')
    await page.addInitScript(({ locale, theme, key }) => {
      localStorage.setItem('fitlab-language', locale); localStorage.setItem('fitlab.theme', theme)
      localStorage.setItem(key, JSON.stringify({ folders: [], characters: [{ id: 'synthetic-pilot', folder: '',
        name: 'Manual <b>{name} $&</b> · ローカル · Локальный', profile: { defaultLevel: 5, levels: { 3300: 0 } } }] }))
    }, { locale, theme, key: CHARACTER_KEY })
    await page.goto('/#fitting')
    const catalog = catalogs[locale], alternate: Language = locale === 'en' ? 'ru' : 'en'
    const title = page.locator('#editor-page .title')
    await expect(title.locator('h1')).toHaveText(fixture.fits[0]!.name)
    await expect(title.locator('#save')).toHaveText(catalog['workbenchTitle.retainedDraft'])
    const initial = await state(page)
    await setLocale(page, alternate)
    await expect(title.locator('#save')).toHaveText(catalogs[alternate]['workbenchTitle.retainedDraft'])
    expect(await state(page)).toBe(initial); await setLocale(page, locale)
    for (const [selector, key] of [
      ['.fit-breadcrumb small', 'workbenchTitle.kicker'], ['#fit-library', 'workbenchTitle.library'],
      ['#undo', 'workbenchTitle.undo'], ['#redo', 'workbenchTitle.redo'], ['#save-fit', 'workbenchTitle.save'],
      ['#export-fit', 'workbenchTitle.export'], ['#implant-config .pilot-caption', 'workbenchTitle.implants'],
      ['#implant-config .pilot-name', 'workbenchTitle.noPlan'], ['.scenario-context', 'workbenchTitle.scenario'],
    ] as const) await expect(title.locator(selector)).toHaveText(catalog[key])
    for (const [selector, key] of [
      ['#rename-fit', 'workbenchTitle.editName'], ['#edit-fit-notes', 'workbenchTitle.editNotes'],
      ['#fit-tags', 'workbenchTitle.tags'], ['.add-fit-tag', 'workbenchTitle.addTag'],
      ['.fit-edit-tools', 'workbenchTitle.editActions'], ['#implant-config', 'workbenchTitle.implants'],
    ] as const) await expect(title.locator(selector)).toHaveAttribute('aria-label', catalog[key])
    await expect(title.locator('#pilot')).toHaveAttribute('aria-label', t(locale, 'workbenchTitle.switchPilot', { name: fixture.fits[0]!.characterName }))
    await review(page, title, info, locale + '-' + theme + '-initial')
    await title.locator('#pilot').click()
    const pilots = page.locator('#pilot-dialog')
    await expect(pilots).toBeVisible()
    await expect(pilots).toHaveAttribute('aria-label', catalog['pilotSelection.title'])
    await expect(pilots).toHaveAccessibleDescription(catalog['pilotSelection.snapshot'])
    await expect(pilots.locator('.pilot-picker-footer')).toHaveText(catalog['pilotSelection.local'])
    await expect(pilots.locator('.pilot-picker-footer')).toHaveAttribute('title', catalog['pilotSelection.snapshot'])
    await expect(pilots.locator('[data-pilot-id="all5"] .pilot-person-name')).toHaveText(catalog['characters.allFive'])
    await expect(pilots.locator('[data-pilot-id="none"] .pilot-person-name')).toHaveText(catalog['characters.none'])
    await expect(pilots.locator('[data-pilot-id="synthetic-pilot"] .pilot-person-name')).toHaveText('Manual <b>{name} $&</b> · ローカル · Локальный')
    const pilotState = await state(page)
    await setLocale(page, alternate)
    await expect(pilots).toHaveAttribute('aria-label', catalogs[alternate]['pilotSelection.title'])
    await expect(pilots).toHaveAccessibleDescription(catalogs[alternate]['pilotSelection.snapshot'])
    expect(await state(page)).toBe(pilotState)
    await setLocale(page, locale)
    // Retain the historical capture basename required by the existing pack registry;
    // it now reviews the delivered local selector, not an unavailable placeholder.
    await review(page, pilots, info, locale + '-' + theme + '-pilotUnavailable')
    await page.keyboard.press('Escape'); await expect(title.locator('#pilot')).toBeFocused()
    for (const [selector, key] of [['#implant-config', 'workbenchTitle.implantsUnavailable'], ['.scenario-context', 'workbenchTitle.scenarioUnavailable']] as const) {
      await title.locator(selector).click()
      if (selector === '#implant-config') {
        await expect(page.locator('#plan-picker .loadout-search')).toBeFocused()
        await expect(page.locator('#plan-picker .loadout-manage')).toHaveText(catalog['planPicker.manage'])
        await page.locator('#plan-picker .loadout-manage').click()
      }
      const dialog = page.locator('.title-unavailable-dialog[open]')
      await expect(dialog).toHaveAttribute('aria-label', catalog['workbenchTitle.unavailable'])
      await expect(dialog.locator('p')).toHaveText(catalog[key])
      const before = await state(page)
      await setLocale(page, alternate)
      await expect(dialog.locator('p')).toHaveText(catalogs[alternate][key])
      expect(await state(page)).toBe(before)
      await setLocale(page, locale)
      await review(page, dialog, info, locale + '-' + theme + '-' + key.split('.').at(-1))
      await page.keyboard.press('Escape'); await expect(title.locator(selector)).toBeFocused()
    }
    const name = '设置 {name} $&', tag = 'タグ {tag}', notes = 'Notes <b>{notes}</b> $&'
    await title.locator('#rename-fit').click()
    const input = title.locator('.fit-name-input')
    await expect(input).toHaveAttribute('aria-label', catalog['workbenchTitle.name'])
    await input.fill(name); await input.press('Enter')
    await expect(title.locator('h1')).toHaveText(name); await expect(title.locator('#rename-fit')).toBeFocused()
    await expect(page.locator('#message')).toHaveText(catalog['workbenchTitle.nameChanged'])
    await expect(title.locator('#save')).toHaveText(catalog['workbenchTitle.retainedDraft'])
    const renamed = await state(page)
    await setLocale(page, alternate)
    await expect(page.locator('#message')).toHaveText(catalogs[alternate]['workbenchTitle.nameChanged'])
    await expect(title.locator('#save')).toHaveText(catalogs[alternate]['workbenchTitle.retainedDraft'])
    expect(await state(page)).toBe(renamed); await setLocale(page, locale)
    await title.locator('#rename-fit').click(); await input.fill('discard'); await input.press('Escape')
    await expect(title.locator('h1')).toHaveText(name)
    await title.locator('#rename-fit').click(); await input.fill('   '); await input.press('Enter')
    await expect(title.locator('h1')).toHaveText(name)
    await title.locator('.add-fit-tag').click()
    const tagInput = title.locator('.fit-tag-input')
    await tagInput.fill(tag); await tagInput.press('Enter')
    await expect(page.locator('#message')).toHaveText(catalog['workbenchTitle.tagsChanged'])
    await setLocale(page, alternate)
    await expect(page.locator('#message')).toHaveText(catalogs[alternate]['workbenchTitle.tagsChanged'])
    await expect(title.locator('.fit-tag').last()).toHaveText(tag); await setLocale(page, locale)
    await title.locator('#edit-fit-notes').click()
    const dialog = page.locator('.notes-dialog[open]'), textarea = dialog.locator('textarea')
    await expect(dialog.locator('#notes-title')).toHaveText(catalog['workbenchTitle.notes'])
    await expect(textarea).toHaveAttribute('placeholder', catalog['workbenchTitle.notesPlaceholder'])
    await textarea.fill(notes); await setLocale(page, alternate)
    await expect(textarea).toHaveValue(notes)
    await expect(dialog.locator('#notes-title')).toHaveText(catalogs[alternate]['workbenchTitle.notes'])
    await setLocale(page, locale); await review(page, dialog, info, locale + '-' + theme + '-notes')
    await dialog.locator('button[type=submit]').click()
    await expect(title.locator('#edit-fit-notes')).toBeFocused()
    await expect(title.locator('#fit-notes-text')).toHaveText(notes)
    await expect(page.locator('#message')).toHaveText(catalog['workbenchTitle.notesChanged'])
    const edited = await state(page)
    await setLocale(page, alternate)
    await expect(page.locator('#message')).toHaveText(catalogs[alternate]['workbenchTitle.notesChanged'])
    expect(await state(page)).toBe(edited); await setLocale(page, locale)
    await title.locator('#edit-fit-notes').click(); await textarea.fill('discard'); await page.keyboard.press('Escape')
    await expect(title.locator('#fit-notes-text')).toHaveText(notes)
    await page.keyboard.press('Control+z'); await expect(title.locator('#fit-notes-text')).toHaveText(fixture.fits[0]!.notes)
    await page.keyboard.press('Control+Shift+z'); await expect(title.locator('#fit-notes-text')).toHaveText(notes)
    await title.locator('#save-fit').click()
    await expect(title.locator('#save')).toHaveText(catalog['workbenchTitle.savedDraft'])
    const saved = await state(page)
    await setLocale(page, alternate)
    await expect(title.locator('#save')).toHaveText(catalogs[alternate]['workbenchTitle.savedDraft'])
    expect(await state(page)).toBe(saved); await setLocale(page, locale)
    await review(page, title, info, locale + '-' + theme + '-edited')
    await page.reload()
    await expect(title.locator('h1')).toHaveText(name)
    await expect(title.locator('#fit-notes-text')).toHaveText(notes)
    await expect(title.locator('.fit-tag').last()).toHaveText(tag)
    await page.evaluate(() => {
      const set = Storage.prototype.setItem
      Storage.prototype.setItem = function (key, value) {
        if (key === 'newfitlab.gui.fixture-drafts.v1') throw new Error('Fixture storage denied')
        return set.call(this, key, value)
      }
    })
    await title.locator('#save-fit').click()
    await expect(title.locator('#save')).toHaveText(catalog['workbenchTitle.failedDraft'])
    await setLocale(page, alternate)
    await expect(title.locator('#save')).toHaveText(catalogs[alternate]['workbenchTitle.failedDraft'])
    await setLocale(page, locale); await review(page, title, info, locale + '-' + theme + '-storage-failure')
    await page.evaluate(async code => {
      const storePath = '/src/lib/workbench/store.svelte.ts', codecPath = '/src/lib/share/codec.ts'
      const { workbench } = await import(/* @vite-ignore */ storePath)
      const { decodeFitCodes } = await import(/* @vite-ignore */ codecPath)
      workbench.importShare(await decodeFitCodes(code))
    }, codes.evf2)
    await expect(title.locator('#save')).toHaveText(catalog['workbenchTitle.importedDraft'])
    const imported = await state(page)
    await setLocale(page, alternate)
    await expect(title.locator('#save')).toHaveText(catalogs[alternate]['workbenchTitle.importedDraft'])
    expect(await state(page)).toBe(imported); await setLocale(page, locale)
    await review(page, title, info, locale + '-' + theme + '-imported')
  })
}
