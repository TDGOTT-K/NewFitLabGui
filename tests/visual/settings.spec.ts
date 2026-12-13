import { expect, test } from '@playwright/test'
import fixture from '../../reference/fixture.json' with { type: 'json' }

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'new', 'Settings interactions target the new UI')
  await page.goto('/#library')
})

test('opens over the current page, traps focus and restores the opener on Escape or close', async ({ page }) => {
  await page.locator('.library-row').click()
  const settings = page.getByRole('link', { name: '设置', exact: true })
  await settings.focus()
  await settings.press('Enter')
  const dialog = page.getByRole('dialog', { name: '设置', exact: true })
  await expect(dialog).toBeVisible()
  await expect(page).toHaveURL(/#fitting$/)
  await expect(page.locator('#settings-theme')).toHaveValue('dark')
  await expect(dialog.getByRole('button', { name: '关闭', exact: true })).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(page.locator('#settings-theme')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(dialog.getByRole('button', { name: '关闭', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).not.toBeVisible()
  await expect(settings).toBeFocused()
  await expect(page.locator('#editor-page')).toBeVisible()
  await settings.click()
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  await expect(settings).toBeFocused()
})

test('route navigation dismisses settings without reverting preferences or the unsaved fit', async ({ page }) => {
  await page.locator('.library-row').click()
  await page.getByRole('button', { name: '编辑装配名称', exact: true }).click()
  const name = page.getByRole('textbox', { name: '装配名称', exact: true })
  await name.fill('Independent settings route draft')
  await name.press('Enter')
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    // Browser-only metadata is retained automatically. A synthetic fitting edit
    // creates the independent unsaved full draft without a Host or user save.
    const next = workbench.snapshot()
    next.fitting.cargo = [{ typeId: 34, count: 1 }]
    workbench.commit(next, { key: 'fitting.initial', params: {} })
  })
  await page.getByRole('link', { name: '设置', exact: true }).click()
  await page.locator('#settings-language').selectOption('en')
  await page.locator('#settings-theme').selectOption('light')
  const dialog = page.locator('#flow-dialog')
  const snapshot = () => page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    return JSON.parse(JSON.stringify({ fit: workbench.fit, fitting: workbench.fitting,
      past: workbench.past, future: workbench.future, dirty: workbench.dirty, revision: workbench.revision,
      inputVersion: workbench.computation.inputVersion,
      local: Object.entries(localStorage), session: Object.entries(sessionStorage) }))
  })
  const before = await snapshot()
  expect(before.dirty).toBe(true)
  expect(before.local).toContainEqual(['fitlab-language', 'en'])
  expect(before.local).toContainEqual(['fitlab.theme', 'light'])
  await page.goBack() // Browser navigation remains possible while the modal is open.
  await expect(page).toHaveURL(/#library$/)
  await expect(dialog).not.toBeVisible()
  await expect(page.getByRole('link', { name: 'Settings', exact: true })).toBeFocused()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.locator('html')).toHaveClass(/light/)
  expect(await snapshot()).toEqual(before)
  await page.getByRole('link', { name: 'Settings', exact: true }).click()
  await expect(dialog).toBeVisible()
  await expect(page.locator('#settings-language')).toHaveValue('en')
  await expect(page.locator('#settings-theme')).toHaveValue('light')
  await page.keyboard.press('Escape')
  await expect(dialog).not.toBeVisible()
  await expect(page.getByRole('link', { name: 'Settings', exact: true })).toBeFocused()
  expect(await snapshot()).toEqual(before)
})

for (const reopen of [false, true]) {
  test(`route dismissal leaves focus with ${reopen ? 'a reopened Settings session' : 'the destination'}`, async ({ page }) => {
    await page.getByRole('link', { name: '设置', exact: true }).click()
    const retainedFocus = await page.evaluate(reopen => new Promise<boolean>(resolve => {
      const dialog = document.querySelector<HTMLDialogElement>('#flow-dialog')!
      const destination = document.querySelector<HTMLAnchorElement>('header a[href="#sandbox"]:not([aria-haspopup])')!
      const settings = document.querySelector<HTMLAnchorElement>('header a[aria-haspopup="dialog"]')!
      const theme = document.querySelector<HTMLSelectElement>('#settings-theme')!
      dialog.addEventListener('close', () => {
        resolve(document.activeElement === (reopen ? theme : destination) && dialog.open === reopen)
      }, { once: true })
      // Native close restores the opener synchronously. Hand focus to the next
      // action before its queued close notification reaches the component.
      window.addEventListener('hashchange', () => {
        if (reopen) {
          settings.focus()
          dialog.addEventListener('focusin', () => theme.focus(), { once: true })
          settings.click()
        } else destination.focus()
      }, { once: true })
      location.hash = '#sandbox'
    }), reopen)
    expect(retainedFocus).toBe(true)
    await expect(page).toHaveURL(/#sandbox$/)
    if (reopen) {
      await page.keyboard.press('Escape')
      await expect(page.locator('#flow-dialog')).not.toBeVisible()
      await expect(page.getByRole('link', { name: '设置', exact: true })).toBeFocused()
    }
    // Later route changes while Settings is closed cannot reuse an old opener.
    await page.locator('header a[href="#sandbox"]:not([aria-haspopup])').focus()
    await page.evaluate(() => { location.hash = '#library' })
    await expect(page).toHaveURL(/#library$/)
    await expect(page.locator('header a[href="#sandbox"]:not([aria-haspopup])')).toBeFocused()
  })
}

test('settings route dismissal preserves personal history until explicit Save', async ({ page }) => {
  await page.addInitScript(hullTypeId => {
    const first = { id: 'personal-12345678-1234-1234-1234-123456789abc', name: 'Synthetic settings fit',
      notes: '', tags: [] as string[], characterName: '', request: { schemaVersion: 'fit-eval-v1', hullTypeId,
        modules: [], drones: [], cargo: [], implants: [], boosters: [], skills: { defaultLevel: 0, levels: {} } } }
    let library = { version: 1, fits: [first], selectedId: first.id }
    const harness = window as unknown as { settingsRouteSaves: unknown[]; fitlabPersonalFits: unknown }
    harness.settingsRouteSaves = []
    // Isolated synthetic persistence only; never reads a real save or Host.
    harness.fitlabPersonalFits = {
      list: async () => ({ ok: true, library: structuredClone(library) }),
      select: async (id: string) => { library.selectedId = id; return { ok: true, library: structuredClone(library) } },
      save: async (fit: typeof first) => {
        harness.settingsRouteSaves.push(structuredClone(fit))
        library = { version: 1, fits: [structuredClone(fit)], selectedId: fit.id }
        return { ok: true, library: structuredClone(library) }
      },
      delete: async () => ({ ok: false, code: 'LIBRARY_NOT_FOUND' }),
    }
  }, fixture.fits[0]!.shipId)
  await page.reload()
  await expect(page.locator('#editor-page h1')).toHaveText('Synthetic settings fit')
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    const next = workbench.snapshot()
    next.metadata.name = 'Unsaved settings fit'
    next.fitting.cargo = [{ typeId: 34, count: 1 }]
    workbench.commit(next, { key: 'fitting.initial', params: {} })
    const future = workbench.snapshot()
    future.metadata.notes = 'Retained redo entry'
    workbench.commit(future, { key: 'fitting.initial', params: {} })
    workbench.undo()
  })
  await page.getByRole('link', { name: '设置', exact: true }).click()
  await page.locator('#settings-language').selectOption('en')
  await page.locator('#settings-theme').selectOption('light')
  const snapshot = () => page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    const libraryPath = '/src/lib/library/personal.svelte.ts'
    const { personalLibrary } = await import(/* @vite-ignore */ libraryPath)
    return JSON.parse(JSON.stringify({ current: workbench.snapshot(), past: workbench.past, future: workbench.future,
      dirty: workbench.dirty, revision: workbench.revision, inputVersion: workbench.computation.inputVersion,
      fits: personalLibrary.fits, selectedId: personalLibrary.selectedId,
      saves: (window as unknown as { settingsRouteSaves: unknown[] }).settingsRouteSaves,
      local: Object.entries(localStorage), session: Object.entries(sessionStorage) }))
  })
  const before = await snapshot()
  expect(before.dirty).toBe(true)
  expect(before.past).toHaveLength(1)
  expect(before.future).toHaveLength(1)
  expect(before.saves).toEqual([])
  await page.evaluate(() => { location.hash = '#sandbox' })
  await expect(page.locator('#flow-dialog')).not.toBeVisible()
  await expect(page).toHaveURL(/#sandbox$/)
  expect(await snapshot()).toEqual(before)
  await page.getByRole('link', { name: 'Settings', exact: true }).click()
  await expect(page.locator('#settings-language')).toHaveValue('en')
  await expect(page.locator('#settings-theme')).toHaveValue('light')
  await page.keyboard.press('Escape')
  expect(await snapshot()).toEqual(before)
  await page.evaluate(() => { location.hash = '#fitting' })
  await expect(page.locator('#editor-page h1')).toHaveText('Unsaved settings fit')
  expect(await snapshot()).toEqual(before)
  await page.locator('#save-fit').click()
  await expect.poll(async () => (await snapshot()).dirty).toBe(false)
  const after = await snapshot()
  expect(after.saves).toHaveLength(1)
  expect(after.fits[0]).toMatchObject({ name: 'Unsaved settings fit', notes: '',
    request: { cargo: [{ typeId: 34, quantity: 1 }] } })
  expect(after.current).toEqual(before.current)
  expect(after.past).toEqual(before.past)
  expect(after.future).toEqual(before.future)
})

test('theme selector and header share a persisted preference in both directions', async ({ page }) => {
  await page.getByRole('link', { name: '设置', exact: true }).click()
  await page.locator('#settings-theme').selectOption('light')
  await expect(page.locator('html')).toHaveClass(/light/)
  await expect(page.getByRole('button', { name: '☾ 夜间', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.reload()
  await expect(page.locator('html')).toHaveClass(/light/)
  await page.getByRole('link', { name: '设置', exact: true }).click()
  await expect(page.locator('#settings-theme')).toHaveValue('light')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '☾ 夜间', exact: true }).click()
  await page.getByRole('link', { name: '设置', exact: true }).click()
  await expect(page.locator('#settings-theme')).toHaveValue('dark')
  await page.locator('#settings-theme').selectOption('light')
  const styles = await page.locator('#flow-dialog').evaluate(element => {
    const dialog = getComputedStyle(element)
    const root = getComputedStyle(document.documentElement)
    return { background: dialog.backgroundColor, text: dialog.color,
      panel: root.getPropertyValue('--panel').trim(), tokenText: root.getPropertyValue('--text').trim() }
  })
  expect(styles).toEqual({ background: 'rgb(241, 245, 246)', text: 'rgb(32, 53, 64)', panel: '#f1f5f6', tokenText: '#203540' })
})

test('opening settings preserves an unsaved character without a navigation confirmation', async ({ page }) => {
  await page.getByRole('link', { name: '角色管理', exact: true }).click()
  await page.getByRole('button', { name: '新增角色或文件夹' }).click()
  await page.getByRole('menuitem', { name: '新建自定义角色', exact: true }).click()
  await page.getByRole('textbox', { name: '角色名称', exact: true }).fill('设置测试草稿')
  await page.getByRole('button', { name: '创建', exact: true }).click()
  await expect(page.getByRole('button', { name: '保存修改', exact: true })).toBeEnabled()
  const storageBefore = await page.evaluate(() => ({ ...localStorage }))
  await page.getByRole('link', { name: '设置', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '设置', exact: true })).toBeVisible()
  await expect(page.locator('dialog[open]')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/#characters$/)
  await expect(page.getByRole('button', { name: '保存修改', exact: true })).toBeEnabled()
  expect(await page.evaluate(() => ({ ...localStorage }))).toEqual(storageBefore)
})

test('all language options are selectable, localize headings and survive reopen/reload', async ({ page }) => {
  await page.getByRole('link', { name: '设置', exact: true }).click()
  const selector = page.locator('#settings-language')
  await expect(selector.locator('option')).toHaveText(['简体中文', '繁體中文', 'English', '日本語', 'Deutsch', 'Русский', 'Français'])
  for (const [locale, title] of [['zh-TW', '設定'], ['en', 'Settings'], ['ja', '設定'],
    ['de', 'Einstellungen'], ['ru', 'Настройки'], ['fr', 'Paramètres'], ['zh-CN', '设置']]) {
    await selector.selectOption(locale)
    await expect(page.locator('html')).toHaveAttribute('lang', locale)
    await expect(page.locator('#settings-title')).toHaveAttribute('lang', locale)
    await expect(page.locator('#settings-title')).toHaveText(title)
  }
  await selector.selectOption('en')
  await page.keyboard.press('Escape')
  await page.getByRole('link', { name: 'Settings', exact: true }).click()
  await expect(selector).toHaveValue('en')
  await page.reload()
  await page.getByRole('link', { name: 'Settings', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Settings', exact: true })).toBeVisible()
  await expect(selector).toHaveValue('en')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.locator('#settings-title')).toHaveAttribute('lang', 'en')
})

test('browser locale, live switching and saved Japanese apply the ordered UI fonts to the body and library', async ({ page }) => {
  const fonts = {
    ja: ['Segoe UI', 'Yu Gothic UI', 'Meiryo', 'sans-serif'],
    en: ['Segoe UI', 'sans-serif'],
    'zh-TW': ['Segoe UI', 'Microsoft JhengHei', 'sans-serif'],
  }
  async function expectFonts(locale: keyof typeof fonts, target = page) {
    await expect(target.locator('html')).toHaveAttribute('lang', locale)
    for (const selector of ['body', '#library-page']) {
      const families = await target.locator(selector).evaluate(element =>
        getComputedStyle(element).fontFamily.split(',').map(name => name.trim().replace(/^['"]|['"]$/g, '')))
      expect(families).toEqual(fonts[locale])
    }
  }

  await page.addInitScript(() => Object.defineProperty(navigator, 'language', { value: 'ja-JP' }))
  await page.reload()
  await expectFonts('ja')
  const query = '設定 · 日本語 {count}'
  await page.locator('#library-search').fill(query)
  const settings = page.getByRole('link', { name: '設定', exact: true })
  await settings.click()
  const language = page.locator('#settings-language')
  await expect(language).toHaveValue('ja')
  await expect(page.locator('#settings-title')).toHaveAttribute('lang', 'ja')
  await expect(page.locator('#settings-theme')).toHaveValue('dark')
  await page.locator('#settings-theme').selectOption('light')
  await language.focus()
  for (const locale of ['en', 'zh-TW', 'ja'] as const) {
    await language.selectOption(locale)
    await expectFonts(locale)
    await expect(language).toBeFocused()
    await expect(page.locator('html')).toHaveClass(/light/)
    await expect(page.locator('#storage-open')).toBeDisabled()
    await expect(page.locator('#storage-status')).not.toBeEmpty()
  }
  await page.keyboard.press('Escape')
  await expect(settings).toBeFocused()
  await expect(page.locator('#library-search')).toHaveValue(query)

  // A fresh page shares preferences but not the ja-JP browser override.
  const restored = await page.context().newPage()
  await restored.goto('/#library')
  await expectFonts('ja', restored)
})

test('backend actions remain disabled without network, private reads or storage writes', async ({ page }) => {
  const requests: string[] = []
  const rendererOrigin = new URL(page.url()).origin
  page.on('request', request => {
    const url = new URL(request.url())
    // Vite serves the renderer's static announcement helpers on reload.
    if (request.resourceType() === 'script' && url.origin === rendererOrigin &&
        url.pathname === '/src/lib/providers/announcements.ts') return
    if (/\/api\/(storage|version|updates?)|announcements|feed\.json/.test(url.href)) requests.push(url.href)
  })
  await page.addInitScript(() => {
    const reads: string[] = [], writes: string[] = []
    const get = Storage.prototype.getItem, set = Storage.prototype.setItem
    Storage.prototype.getItem = function (key: string) { reads.push(key); return get.call(this, key) }
    Storage.prototype.setItem = function (key: string, value: string) { writes.push(key); return set.call(this, key, value) }
    Object.assign(window, { settingsStorageAudit: { reads, writes } })
  })
  await page.reload()
  const before = await page.evaluate(() => ({ ...localStorage }))
  const baselineReads = await page.evaluate(() => (window as unknown as {
    settingsStorageAudit: { reads: string[] }
  }).settingsStorageAudit.reads.length)
  await page.getByRole('link', { name: '设置', exact: true }).click()
  const directory = page.locator('#storage-directory')
  await expect(directory).toBeDisabled()
  await expect(directory).toHaveValue('暂不可用')
  for (const selector of ['#storage-choose', '#storage-open', '#storage-migrate', '[data-update-check]', '[data-update-center]']) {
    await expect(page.locator(selector)).toBeDisabled()
  }
  await expect(page.getByRole('button', { name: '查看公告', exact: true })).toBeDisabled()
  await expect(page.locator('#storage-status')).toContainText('不会读取、打开或迁移当前目录')
  await expect(page.locator('[data-update-status]')).toContainText('尚未接入')
  await expect(page.locator('[data-announcement-status]')).toContainText('暂不可用')
  await expect(page.locator('#flow-dialog')).not.toContainText(/v0\.1\.5|D:\\FitLab\\Data|共 0 条|最新版本|迁移成功/)
  // Even a programmatic click cannot start a disconnected backend operation.
  await page.locator('#flow-dialog').evaluate(dialog => {
    dialog.querySelectorAll<HTMLButtonElement>('.storage-actions button').forEach(button => button.click())
  })
  await page.keyboard.press('Escape')
  expect(requests).toEqual([])
  const audit = await page.evaluate(() => (window as unknown as {
    settingsStorageAudit: { reads: string[]; writes: string[] }
  }).settingsStorageAudit)
  expect(audit.writes).toEqual([])
  expect(audit.reads.slice(baselineReads)).toEqual([])
  expect(await page.evaluate(() => ({ ...localStorage }))).toEqual(before)
})

test('invalid preference and blocked persistence do not prevent appearance changes', async ({ page }) => {
  await page.addInitScript(() => {
    const get = Storage.prototype.getItem
    Storage.prototype.getItem = function (key: string) {
      if (key === 'fitlab-language') return '__proto__'
      return get.call(this, key)
    }
    Storage.prototype.setItem = function () { throw new Error('Storage blocked') }
  })
  await page.reload()
  await page.getByRole('link', { name: '设置', exact: true }).click()
  await expect(page.locator('#settings-language')).toHaveValue('zh-CN')
  await page.locator('#settings-language').selectOption('en')
  await expect(page.locator('#settings-title')).toHaveText('Settings')
  await page.locator('#settings-theme').selectOption('light')
  await expect(page.locator('html')).toHaveClass(/light/)
})
