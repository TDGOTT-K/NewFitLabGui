import { expect, test, type Page } from '@playwright/test'
import fixture from '../../reference/fixture.json' with { type: 'json' }

const KEY = 'newfitlab.gui.fixture-drafts.v1'
async function openFixture(page: Page) {
  // The row is the readiness boundary; decorative artwork must not consume
  // the hook's timeout before the first interaction can even begin.
  await page.goto('/#library', { waitUntil: 'domcontentloaded' })
  await page.locator('.library-row').click()
}
test.beforeEach(async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'new', 'GUI metadata interactions only')
  await openFixture(page)
})

test('fixture startup remains usable while decorative ship artwork is pending', async ({ page }) => {
  await page.goto('about:blank')
  let release!: () => void
  let requested!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  const artwork = new Promise<void>(resolve => { requested = resolve })
  await page.route('**/rifter.png', async route => {
    requested()
    await pending
    await route.continue()
  })
  let loaded = false
  page.once('load', () => { loaded = true })
  try {
    await openFixture(page)
    await artwork
    expect(loaded).toBe(false)
    await expect(page.locator('#editor-page h1')).toHaveText('裂谷级 · 参考装配')
    await page.getByRole('button', { name: '编辑装配名称' }).click()
    const name = page.getByRole('textbox', { name: '装配名称', exact: true })
    await name.fill('Artwork-independent fixture'); await name.press('Enter')
    await expect(page.locator('#editor-page h1')).toHaveText('Artwork-independent fixture')
  } finally {
    release()
  }
  await page.waitForLoadState('load')
})

test('fixture identity, navigation and pending engine/component boundaries', async ({ page }) => {
  await expect(page).toHaveURL(/#fitting$/)
  await expect(page.locator('#editor-page h1')).toHaveText('裂谷级 · 参考装配')
  await expect(page.locator('#fit-tags')).toContainText('参考')
  await expect(page.locator('#fit-notes-text')).toHaveText('固定视觉样例，不含个人存档')
  await expect(page.locator('#pilot')).toHaveAttribute('title', '无技能 · 基础对照')
  await expect(page.locator('.inspector')).toContainText('资源、属性与估价暂不可用')
  await expect(page.locator('#message')).toContainText('参考环境不连接计算引擎')
  await expect(page.locator('#undo')).toBeDisabled()
  await expect(page.locator('#redo')).toBeDisabled()
  await page.locator('#pilot').click()
  const pilots = page.locator('#pilot-dialog')
  await expect(pilots).toHaveAttribute('aria-label', '选择本地角色技能')
  await expect(pilots).toHaveAccessibleDescription(/不会在线同步或自动更新/)
  await expect(pilots.locator('.pilot-picker-footer')).toContainText('非在线同步')
  await page.keyboard.press('Escape')
  await expect(page.locator('#pilot')).toBeFocused()
  for (const selector of ['#implant-config', '.scenario-context']) {
    await page.locator(selector).click()
    if (selector === '#implant-config') await page.locator('#plan-picker .loadout-manage').click()
    const notice = page.getByRole('dialog', { name: '功能尚未接入' })
    await expect(notice).toContainText('尚未接入')
    await page.keyboard.press('Escape')
    await expect(notice).not.toBeVisible()
  }
  await page.locator('#export-fit').click()
  const exported = page.getByRole('dialog', { name: '导出 EVF2 分享码' })
  await expect(exported).toContainText('明确导出 EVF2')
  await expect(exported.getByRole('textbox', { name: '分享码' })).toHaveValue(/^EVFB:/)
  await page.keyboard.press('Escape')
  await expect(page.locator('#export-fit')).toBeFocused()
  await page.getByRole('link', { name: '← 装配库', exact: true }).click()
  await expect(page.locator('.library-row')).toContainText('裂谷级 · 参考装配')
  await page.goBack()
  await expect(page.locator('#editor-page')).toBeVisible()
  await page.reload()
  await expect(page.locator('#editor-page h1')).toHaveText('裂谷级 · 参考装配')
})

test('title editing commits on Enter/blur, cancels Escape and rejects empty names', async ({ page }) => {
  const edit = page.getByRole('button', { name: '编辑装配名称' })
  const input = page.getByRole('textbox', { name: '装配名称', exact: true })
  await edit.click()
  await expect(input).toBeFocused()
  await input.fill('  GUI 装配  ')
  await input.press('Enter')
  await expect(page.locator('#editor-page h1')).toHaveText('GUI 装配')
  await expect(edit).toBeFocused()
  await edit.click(); await input.fill('discard'); await input.press('Escape')
  await expect(page.locator('#editor-page h1')).toHaveText('GUI 装配')
  await edit.click(); await input.fill('   '); await input.press('Enter')
  await expect(page.locator('#editor-page h1')).toHaveText('GUI 装配')
  await edit.click(); await input.fill('blur commit'); await page.locator('#fit-notes-text').click()
  await expect(page.locator('#editor-page h1')).toHaveText('blur commit')
  await expect(page.locator('#undo')).toBeEnabled()
})

test('notes apply/cancel, tags add/edit/remove and local undo/redo', async ({ page }) => {
  const edit = page.getByRole('button', { name: '编辑装配备注' })
  const dialog = page.getByRole('dialog', { name: '装配备注', exact: true })
  const notes = dialog.getByRole('textbox', { name: '装配备注' })
  await edit.click(); await notes.fill('cancelled'); await page.keyboard.press('Escape')
  await expect(edit).toBeFocused()
  await expect(page.locator('#fit-notes-text')).toHaveText('固定视觉样例，不含个人存档')
  await edit.click(); await notes.fill('  GUI notes\nsecond line  '); await dialog.getByRole('button', { name: '应用', exact: true }).click()
  await expect(page.locator('#fit-notes-text')).toHaveText('GUI notes\nsecond line')
  await page.getByRole('button', { name: '添加标签', exact: true }).click()
  const tag = page.getByRole('textbox', { name: '装配标签', exact: true })
  await tag.fill('GUI'); await tag.press('Enter')
  await expect(page.locator('.fit-tag')).toHaveText(['参考', 'GUI'])
  await page.locator('.fit-tag').last().click(); await tag.fill('参考'); await tag.press('Enter')
  await expect(page.locator('.fit-tag')).toHaveText(['参考'])
  await page.getByRole('button', { name: '添加标签', exact: true }).click()
  await tag.fill('GUI'); await tag.press('Enter')
  await expect(page.locator('.fit-tag')).toHaveText(['参考', 'GUI'])
  await page.locator('.fit-tag').last().click(); await tag.fill('discard'); await tag.press('Escape')
  await expect(page.locator('.fit-tag')).toHaveText(['参考', 'GUI'])
  await page.locator('.fit-tag').last().click(); await tag.fill(''); await tag.press('Enter')
  await expect(page.locator('.fit-tag')).toHaveText(['参考'])
  await page.keyboard.press('Control+z')
  await expect(page.locator('.fit-tag')).toHaveText(['参考', 'GUI'])
  await page.keyboard.press('Control+Shift+z')
  await expect(page.locator('.fit-tag')).toHaveText(['参考'])
  await page.locator('#undo').click()
  await expect(page.locator('.fit-tag')).toHaveText(['参考', 'GUI'])
  await page.locator('#redo').click()
  await expect(page.locator('.fit-tag')).toHaveText(['参考'])
  await edit.click(); await notes.fill(''); await dialog.getByRole('button', { name: '应用', exact: true }).click()
  await expect(page.locator('#fit-notes-text')).toHaveText('暂无备注')
})

async function openTaggedFixture(page: Page, tags: string[], theme = 'dark') {
  const { id: fitId, name, notes } = fixture.fits[0]!
  const draft = { fitId, name, notes, tags }
  await page.evaluate(({ key, draft, theme }) => {
    localStorage.setItem(key, JSON.stringify(draft))
    localStorage.setItem('fitlab-language', 'de')
    localStorage.setItem('fitlab.theme', theme)
  }, { key: KEY, draft, theme })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(page.locator('#fit-tags .fit-tag')).toHaveText(tags)
  return draft
}

async function expectTagLayout(page: Page, tags: string[], index: number, wrapped: boolean) {
  const { left, right, items } = await page.locator('#fit-tags').evaluate(row => {
    const { left, right } = row.getBoundingClientRect()
    const items = Array.from(row.children, child => {
      const { left, right, top, bottom, width } = child.getBoundingClientRect()
      const label = child instanceof HTMLInputElement ? 'input' : child.textContent
      return { label, left, right, top, bottom, width }
    })
    return { left, right, items }
  })
  const expected = [...tags]
  expected.splice(index, 1, 'input')
  expect(items.map(item => item.label)).toEqual([...expected, '＋'])
  expect(items[index]!.width).toBe(170)
  expect(items.at(-1)!.top > items[0]!.bottom).toBe(wrapped)

  // The old row packs controls in source order with a 5px gap, wrapping at its edge.
  for (const [i, item] of items.entries()) {
    const prev = items[i - 1]
    expect(item.right).toBeLessThanOrEqual(right)
    if (prev && prev.right + 5 + item.width <= right) {
      expect(item.left).toBe(prev.right + 5)
      expect(item.top).toBeLessThan(prev.bottom)
    } else {
      expect(item.left).toBe(left)
      if (prev) expect(item.top).toBeGreaterThanOrEqual(prev.bottom + 5)
    }
  }
}

for (const theme of ['dark', 'light']) {
  test(`title tag editor occupies the selected chip or the new slot before Add (${theme})`, async ({ page }) => {
    const tags = ['Schildabwehr', 'Flottenhilfe', 'Antriebssystem']
    await openTaggedFixture(page, tags, theme)
    const row = page.locator('#fit-tags')
    const chips = row.locator('.fit-tag')
    const input = row.locator('.fit-tag-input')
    const add = row.locator('.add-fit-tag')
    for (const width of [1440, 960]) {
      await page.setViewportSize({ width, height: 900 })
      for (const [index, value] of [...tags, ''].entries()) {
        const trigger = value ? chips.nth(index) : add
        if (index === 1) await trigger.press('Enter')
        else await trigger.click()
        await expect(input).toBeFocused()
        await expect(input).toHaveValue(value)
        const selection = await input.evaluate(el => el instanceof HTMLInputElement && [el.selectionStart, el.selectionEnd])
        expect(selection).toEqual([0, value.length])
        await expectTagLayout(page, tags, index, width === 960)
        if (!value) await input.fill('   ')
        await input.press(value ? 'Escape' : 'Enter')
        await expect(add).toBeFocused()
        await expect(chips).toHaveText(tags)
      }
    }
    await expect(page.locator('#undo')).toBeDisabled()
  })
}

test('editing a middle title tag retains only the committed value and one undo step', async ({ page }) => {
  const tags = ['Alpha', 'Beta', 'Gamma']
  const draft = await openTaggedFixture(page, tags)
  const stored = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)!), KEY)
  const row = page.locator('#fit-tags')
  const chips = row.locator('.fit-tag')
  const input = row.locator('.fit-tag-input')
  const add = row.locator('.add-fit-tag')

  await chips.first().click()
  await input.press('Enter')
  await expect(add).toBeFocused()
  await chips.nth(1).click()
  await input.fill('編集中')
  for (const key of ['Enter', 'Escape']) {
    await input.dispatchEvent('keydown', { key, isComposing: true })
    await expect(input).toHaveValue('編集中')
  }
  await input.press('Escape')
  await expect(add).toBeFocused()
  await expect(chips).toHaveText(tags)
  await expect(page.locator('#undo')).toBeDisabled()

  await chips.nth(1).click()
  await input.fill('  Zwei  二  ')
  expect(await stored()).toEqual(draft)
  await input.press('Tab')
  await expect(chips.nth(2)).toBeFocused()
  const renamed = ['Alpha', 'Zwei  二', 'Gamma']
  expect(await stored()).toEqual({ ...draft, tags: renamed })
  await page.locator('#undo').click()
  await expect(chips).toHaveText(tags)
  await expect(page.locator('#undo')).toBeDisabled()
  await page.locator('#redo').click()
  await expect(chips).toHaveText(renamed)
  await page.locator('#save-fit').click()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(row.locator('.fit-tag')).toHaveText(renamed)
})

test('IME composition does not commit or cancel a metadata edit', async ({ page }) => {
  const editor = page.locator('#editor-page')
  await page.locator('#rename-fit').click()
  const name = page.locator('.fit-name-input')
  await name.fill('組み立て中')
  await name.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  await expect(name).toBeVisible()
  await name.dispatchEvent('keydown', { key: 'Escape', isComposing: true })
  await expect(name).toHaveValue('組み立て中')
  await name.press('Enter')
  await expect(page.locator('#editor-page h1')).toHaveText('組み立て中')
  await editor.locator('.add-fit-tag').click()
  const tag = editor.locator('.fit-tag-input')
  await tag.fill('編集中')
  await tag.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  await expect(tag).toBeVisible()
  await tag.press('Escape')
  await expect(editor.locator('.fit-tag')).toHaveText(['参考'])
})

test('new edits invalidate redo and textbox shortcuts stay native', async ({ page }) => {
  const edit = page.getByRole('button', { name: '编辑装配名称' })
  const name = page.getByRole('textbox', { name: '装配名称', exact: true })
  await edit.click(); await name.fill('First'); await name.press('Enter')
  await page.keyboard.press('Control+z')
  await expect(page.locator('#editor-page h1')).toHaveText('裂谷级 · 参考装配')
  await page.keyboard.press('Control+y')
  await expect(page.locator('#editor-page h1')).toHaveText('First')
  await page.keyboard.press('Control+z')
  await edit.click(); await name.fill('Second')
  await name.press('Control+s')
  await expect(name).toBeVisible()
  await expect(page.locator('#save')).not.toContainText('草稿已保存')
  await name.press('Enter')
  await expect(page.locator('#redo')).toBeDisabled()
  await page.keyboard.press('Control+y')
  await expect(page.locator('#editor-page h1')).toHaveText('Second')
})

test('draft save/reload stays separate from legacy storage and fixed library', async ({ page }) => {
  const requests: string[] = []
  page.on('request', request => { if (request.method() !== 'GET') requests.push(request.url()) })
  await page.evaluate(() => localStorage.setItem('fitlab-working-draft', '{"name":"legacy sentinel"}'))
  await page.getByRole('button', { name: '编辑装配名称' }).click()
  const name = page.getByRole('textbox', { name: '装配名称', exact: true })
  await name.fill('Saved GUI draft'); await name.press('Enter')
  await page.locator('#save-fit').click()
  await expect(page.locator('#save')).toHaveText('草稿已保存 · 仅存于本机 GUI')
  await expect(page.locator('#message')).toContainText('不会修改固定样例或个人存档')
  await page.reload()
  await expect(page.locator('#editor-page h1')).toHaveText('Saved GUI draft')
  await page.getByRole('link', { name: '← 装配库', exact: true }).click()
  await expect(page.locator('.library-row')).toContainText('裂谷级 · 参考装配')
  await page.locator('.library-row').click()
  await expect(page.locator('#editor-page h1')).toHaveText('Saved GUI draft')
  const saved = await page.evaluate(key => ({ draft: JSON.parse(localStorage.getItem(key)!),
    legacy: localStorage.getItem('fitlab-working-draft'), keys: Object.keys(localStorage) }), KEY)
  expect(saved.draft).toEqual({ fitId: 'visual-rifter', name: 'Saved GUI draft', notes: '固定视觉样例，不含个人存档', tags: ['参考'] })
  expect(saved.legacy).toBe('{"name":"legacy sentinel"}')
  expect(saved.keys.sort()).toEqual([KEY, 'fitlab-working-draft'].sort())
  expect(requests).toEqual([])
})

test('malformed drafts fall back to the fixture; blocked storage leaves edits usable', async ({ page }) => {
  await page.evaluate(key => localStorage.setItem(key, '{invalid'), KEY)
  await page.reload()
  await expect(page.locator('#editor-page h1')).toHaveText('裂谷级 · 参考装配')
  await page.addInitScript(key => {
    const get = Storage.prototype.getItem, set = Storage.prototype.setItem
    Storage.prototype.getItem = function (k) { if (k === key) throw new Error('blocked'); return get.call(this, k) }
    Storage.prototype.setItem = function (k, v) { if (k === key) throw new Error('quota'); set.call(this, k, v) }
  }, KEY)
  await page.reload()
  await page.getByRole('button', { name: '编辑装配名称' }).click()
  const name = page.getByRole('textbox', { name: '装配名称', exact: true })
  await name.fill('In memory'); await name.press('Enter')
  await page.locator('#save-fit').click()
  await expect(page.locator('#save')).toContainText('草稿存储失败')
  await expect(page.locator('#editor-page h1')).toHaveText('In memory')
  await page.locator('#undo').click()
  await expect(page.locator('#editor-page h1')).toHaveText('裂谷级 · 参考装配')
})

test('light theme keeps editing/footer layout and unavailable values', async ({ page }) => {
  await page.getByRole('button', { name: '☼ 日间', exact: true }).click()
  await expect(page.locator('html')).toHaveClass(/light/)
  await page.getByRole('button', { name: '编辑装配名称' }).click()
  const name = page.getByRole('textbox', { name: '装配名称', exact: true })
  await name.fill('日间草稿'); await name.press('Enter')
  await page.keyboard.press('Control+s')
  await expect(page.locator('#save')).toContainText('仅存于本机 GUI')
  await expect(page.locator('.inspector')).toContainText('暂不可用')
  const dimensions = await page.locator('#editor-page .title, footer.status').evaluateAll(elements =>
    elements.map(element => ({ width: element.getBoundingClientRect().width, right: element.getBoundingClientRect().right })))
  expect(dimensions).toEqual([{ width: 1412, right: 1426 }, { width: 1412, right: 1426 }])
})
