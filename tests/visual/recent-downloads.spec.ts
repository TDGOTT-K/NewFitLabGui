import { expect, test, type Page } from '@playwright/test'
import { catalogs } from '../../src/lib/i18n/keyed/messages'
import { languages, type Language } from '../../src/lib/i18n/languages'

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'new', 'Recent downloads renderer interactions')
})

for (const theme of ['dark', 'light']) {
  test(`recent downloads: native activation, placement and dismissal in all locales (${theme})`, async ({ page }, info) => {
    await page.addInitScript(value => localStorage.setItem('fitlab.theme', value), theme)
    await page.goto('/#library')
    const entry = page.locator('header .download-entry')
    await expect(entry).toHaveAttribute('aria-haspopup', 'dialog')
    await expect(entry).toHaveAttribute('aria-expanded', 'false')
    await expect(entry).toHaveAttribute('popovertargetaction', 'toggle')
    for (const locale of Object.keys(languages) as Language[]) {
      await page.evaluate(async value => {
        const path = '/src/lib/settings/language.svelte.ts'
        const { language } = await import(/* @vite-ignore */ path)
        language.set(value)
      }, locale)
      const copy = catalogs[locale]
      const popup = page.getByRole('dialog', { name: copy['header.downloads.recent'] })
      await expect(entry).toHaveAttribute('title', copy['header.downloadCenter'])
      await entry.press('Enter')
      await expect(entry).toHaveAttribute('aria-expanded', 'true')
      await expect(entry).toBeFocused()
      await expect(popup).toHaveAttribute('popover', 'auto')
      await expect(popup).toHaveAttribute('id', (await entry.getAttribute('popovertarget'))!)
      await expect(popup.locator('.download-empty')).toHaveText(copy['header.downloads.unavailable'])
      await expect(popup.locator('article, a')).toHaveCount(0)
      const center = popup.locator('.download-center-link')
      await expect(center).toBeDisabled()
      await expect(center).toContainText(copy['settings.updates.download'])
      await expect(center).toContainText(copy['settings.unavailable'])
      const bounds = (await entry.boundingBox())!, panel = (await popup.boundingBox())!
      expect(panel.y).toBeCloseTo(bounds.y + bounds.height + 12)
      expect(panel.x + panel.width).toBeCloseTo(bounds.x + bounds.width)
      expect(panel.width).toBe(390)
      expect(await popup.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      await info.attach(`recent-${theme}-${locale}`, { body: await page.screenshot(), contentType: 'image/png' })
      await page.keyboard.press('Escape')
      await expect(entry).toHaveAttribute('aria-expanded', 'false')
      await expect(entry).toBeFocused()
    }
    await entry.press('Space')
    await expect(entry).toHaveAttribute('aria-expanded', 'true')
    await entry.click()
    await expect(entry).toHaveAttribute('aria-expanded', 'false')
    await entry.click()
    await expect(entry).toHaveAttribute('aria-expanded', 'true')
    await page.locator('header .mark').click()
    await expect(entry).toHaveAttribute('aria-expanded', 'false')
    await expect(page).toHaveURL(/#library$/)
  })
}

function snapshot(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench: w } = await import(/* @vite-ignore */ path)
    return JSON.stringify({
      draft: w.snapshot(), selection: w.selectedTarget, past: w.past, future: w.future,
      dirty: w.dirty, revision: w.revision, inputVersion: w.computation.inputVersion,
      local: { ...localStorage }, session: { ...sessionStorage },
    })
  })
}

test('opening downloads and moving to Settings or About preserves the unsaved fit and modal focus', async ({ page }) => {
  await page.goto('/#library')
  await page.locator('.library-row').click()
  await expect(page.locator('#editor-page')).toBeVisible()
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const next = workbench.snapshot()
    next.fitting.cargo = [{ typeId: 34, count: 1 }]
    workbench.commit(next, { key: 'fitting.initial', params: {} })
  })
  const before = await snapshot(page)
  expect(JSON.parse(before).dirty).toBe(true)
  const entry = page.locator('header .download-entry')
  for (const name of ['设置', '开发者介绍']) {
    await entry.click()
    await expect(entry).toHaveAttribute('aria-expanded', 'true')
    const opener = page.getByRole('link', { name, exact: true })
    await opener.click()
    await expect(page.locator('dialog[open]')).toBeVisible()
    await expect(entry).toHaveAttribute('aria-expanded', 'false')
    await expect(page.locator('dialog[open]:focus-within')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(opener).toBeFocused()
    await expect(page).toHaveURL(/#fitting$/)
    expect(await snapshot(page)).toBe(before)
  }
})

test('an unsaved character survives keyboard dismissal and reopening', async ({ page }) => {
  await page.goto('/#characters')
  await page.locator('#character-add').click()
  await page.getByRole('menuitem', { name: '新建自定义角色', exact: true }).click()
  await page.locator('.character-action-dialog input').fill('Unsaved {name}')
  await page.locator('.character-action-dialog button[type=submit]').click()
  await expect(page.locator('#character-save')).toBeEnabled()
  const before = await snapshot(page)
  const entry = page.locator('header .download-entry')
  await entry.press('Space')
  await expect(entry).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('Escape')
  await expect(entry).toBeFocused()
  await entry.click()
  await expect(page.locator('.download-center-link')).toBeDisabled()
  await entry.click()
  await expect(page.locator('.character-edit-footer')).toContainText('Unsaved {name}')
  await expect(page.locator('#character-save')).toBeEnabled()
  await expect(page).toHaveURL(/#characters$/)
  expect(await snapshot(page)).toBe(before)
})

// Isolated component instance. The production entry has no source, test switch or global event port.
function mountFixture(page: Page) {
  return page.evaluateHandle(async () => {
    const entry = await (await fetch('/src/main.ts')).text()
    const runtime = /from ["']([^"']+\/svelte\.js[^"']*)["']/.exec(entry)?.[1]
    if (!runtime) throw new Error('Application Svelte runtime not found')
    const path = '/src/lib/ui/RecentDownloads.svelte'
    const { mount, unmount } = await import(/* @vite-ignore */ runtime)
    const { default: RecentDownloads } = await import(/* @vite-ignore */ path)
    const target = document.createElement('div')
    target.id = 'isolated-downloads'
    target.style.cssText = 'position:fixed;top:12px;right:0;z-index:100'
    document.body.append(target)
    let push!: (rows: unknown) => void, resolve!: (rows: unknown) => void, reject!: () => void
    let stopped = false
    const initial = new Promise((ok, fail) => { resolve = ok; reject = fail })
    const source = {
      list: () => initial,
      subscribe(receive: typeof push) { push = receive; return () => { stopped = true } },
    }
    const component = mount(RecentDownloads, { target, props: { source } })
    const button = target.querySelector('button')!
    return {
      send: (rows: unknown) => push(rows), resolve, reject,
      click: () => button.click(),
      async close() { await unmount(component); target.remove(); return stopped },
    }
  })
}

const handed = { id: 'a', name: '<b>{name} $&</b>', kind: 'export', status: 'handed', time: 4000, size: 1024 }
const checking = { id: 'b', name: 'Check', kind: 'update', status: 'checking', time: 1000 }
const active = { id: 'c', name: 'Transfer', kind: 'file', status: 'downloading', time: 3000 }

test('only the four newest tasks are shown; activity counts all and only the three running phases', async ({ page }, info) => {
  await page.goto('/#library')
  const source = await mountFixture(page)
  const entry = page.locator('#isolated-downloads .download-entry')
  const popup = page.locator('#isolated-downloads .download-popover')
  const cards = popup.locator('article')
  await entry.click()
  await expect(popup.locator('.download-empty')).toHaveText('正在读取最近下载…')
  await source.evaluate(f => f.resolve([]))
  await expect(popup.locator('.download-empty')).toHaveText('暂无下载任务')
  await source.evaluate((f, row) => f.send([row]), handed)
  await expect(cards).toHaveCount(1)
  await expect(cards.locator('strong')).toHaveText(handed.name)
  await expect(cards.locator('.download-detail')).toHaveText('已交给浏览器保存 · 1.0 KB')

  const completed = { id: 'd', name: 'Complete', kind: 'file', status: 'completed', time: 2000 }
  const preparing = { id: 'e', name: 'Backup', kind: 'update', status: 'preparing', time: 5000, notes: ['X'.repeat(1800)] }
  await source.evaluate((f, rows) => f.send(rows), [active, completed, checking, handed, preparing])
  await expect(cards.locator('strong')).toHaveText(['Backup', handed.name, 'Transfer', 'Complete'])
  await expect(cards.last()).toContainText('已完成 · 大小未知')
  await expect(cards.nth(2)).not.toContainText('0%')
  await expect(popup.locator('progress:indeterminate')).toHaveCount(1)
  await expect(entry).toHaveAttribute('title', '下载中心 · 3 项进行中')
  await expect(entry).toHaveAttribute('data-active', 'true')
  expect(await entry.evaluate(el => getComputedStyle(el, '::after').width)).toBe('6px')
  await info.attach('recent-four', { body: await page.screenshot(), contentType: 'image/png' })
  await popup.locator('summary').click()
  await popup.hover()
  await page.mouse.wheel(0, 400)
  await expect.poll(() => popup.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
  expect(await popup.evaluate(el => el.scrollWidth <= el.clientWidth && el.offsetHeight <= innerHeight * .7)).toBe(true)
  await page.keyboard.press('Escape')
  await expect(entry).toHaveAttribute('aria-expanded', 'false')
  await source.evaluate((f, rows) => f.send(rows), [handed, completed, { ...active, status: 'paused' }, { ...preparing, status: 'downloaded' }])
  await expect(entry).toHaveAttribute('data-active', 'false')
  await expect(entry).toHaveAttribute('title', '下载中心')
  await expect(popup).toBeHidden()
  await entry.click()
  await expect(cards).toHaveCount(4)
  await expect(cards.first()).toContainText('等待安装')
  await expect(cards.nth(2)).toContainText('已暂停')
  expect(await source.evaluate(f => f.close())).toBe(true)
})

test('late reads, rejected or unknown lists and detached owners cannot replace current activity or focus', async ({ page }) => {
  await page.goto('/#library')
  const entry = page.locator('#isolated-downloads .download-entry')
  const popup = page.locator('#isolated-downloads .download-popover')
  const old = await mountFixture(page)
  await entry.click()
  await expect(popup).toBeVisible()
  expect(await old.evaluate(f => f.close())).toBe(true)

  const current = await mountFixture(page)
  await entry.click()
  await current.evaluate(f => f.reject())
  await expect(popup.locator('.download-empty')).toHaveText('无法读取最近下载')
  await current.evaluate(f => f.send(undefined))
  await expect(popup.locator('.download-empty')).toHaveText('最近下载暂不可用')
  await current.evaluate((f, row) => f.send([row]), { ...active, percent: 42 })
  await expect(popup.locator('progress')).toHaveAttribute('value', '42')
  await expect(entry).toHaveAttribute('title', '下载中心 · 1 项进行中')
  await page.getByRole('link', { name: '设置', exact: true }).click()
  await expect(popup).toBeHidden()
  const close = page.locator('dialog[open]').getByRole('button', { name: '关闭', exact: true })
  await expect(close).toBeFocused()
  await old.evaluate((f, row) => { f.resolve([]); f.send([row]); f.click() }, handed)
  await expect(close).toBeFocused()
  await expect(entry).toHaveAttribute('title', '下载中心 · 1 项进行中')
  await page.keyboard.press('Escape')
  await expect(popup).toBeHidden()
  await current.evaluate(f => f.close())

  const delayed = await mountFixture(page)
  await entry.click()
  await delayed.evaluate((f, row) => { f.send([row]); f.resolve([]) }, checking)
  await expect(popup.locator('article')).toContainText('检查更新中')
  await expect(entry).toHaveAttribute('title', '下载中心 · 1 项进行中')
  await delayed.evaluate(f => f.close())
})
