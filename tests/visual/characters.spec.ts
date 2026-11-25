import { expect, test, type Page } from '@playwright/test'
import { CHARACTER_KEY } from '../../src/lib/characters/model'
import { t } from '../../src/lib/i18n/keyed/messages'
import type { Language } from '../../src/lib/i18n/languages'

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'new', 'GUI interaction checks')
  await page.goto('/#characters')
  await expect(page.locator('#character-skill-count')).toHaveText('0 项已学技能')
})
async function newCharacter(page: Page, name: string) {
  await page.getByRole('button', { name: '新增角色或文件夹' }).click()
  await page.getByRole('menuitem', { name: '新建自定义角色', exact: true }).click()
  await page.getByRole('textbox', { name: '角色名称', exact: true }).fill(name)
  await page.getByRole('button', { name: '创建', exact: true }).click()
}
async function menu(page: Page, name: string) { await page.locator('.character-person').filter({ hasText: name }).click({ button:'right' }) }

test('separate built-ins, roster/search/keyboard and read-only skills', async ({ page }) => {
  await expect(page.locator('.character-person')).toHaveCount(2)
  await page.locator('.character-person').filter({ hasText:'全技能 V' }).click()
  await expect(page.locator('#character-skill-count')).toHaveText('505 项已学技能')
  await page.getByRole('textbox', { name:'搜索技能' }).fill('Gunnery')
  await expect(page.getByRole('button', { name:'射击学', exact:true })).toBeVisible()
  await expect(page.getByRole('button', { name:'射击学 3 级', exact:true })).toBeDisabled()
  await page.getByRole('button', { name:'射击学 3 级', exact:true }).dispatchEvent('click')
  await expect(page.getByRole('button', { name:'射击学 5 级', exact:true })).toHaveAttribute('aria-pressed','true')
  await page.locator('#character-list').focus()
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('#character-skill-count')).toHaveText('0 项已学技能')
  await page.locator('#skills-learned').uncheck()
  await expect(page.locator('.character-skill-group')).not.toHaveCount(0)
  await page.locator('#character-search').fill('全技能')
  await expect(page.locator('.character-person')).toHaveCount(1)
  await page.locator('#character-search').fill('默认')
  await expect(page.locator('.character-person')).toHaveCount(2)
  expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBeNull()
})

test('create, skill selection/toggle, save, reload, rename/copy/delete without legacy access', async ({ page }) => {
  await page.evaluate(() => { localStorage.setItem('fitlab-pilot-avatars','legacy-sentinel'); localStorage.setItem('fitlab-character-draft','legacy-sentinel') })
  await newCharacter(page,'GUI 测试角色')
  await page.locator('#skill-search').fill('射击学')
  await page.getByRole('button', { name:'射击学 3 级',exact:true }).click()
  await expect(page.locator('#character-status')).toContainText('前置需求和技能点尚不可用')
  await expect(page.locator('#character-skill-count')).toHaveText('1 项已学技能')
  await page.getByRole('button', { name:'射击学 3 级',exact:true }).click()
  await expect(page.locator('#character-skill-count')).toHaveText('0 项已学技能')
  await page.getByRole('button', { name:'射击学 4 级',exact:true }).click()
  await page.getByRole('button', { name:'保存修改',exact:true }).click()
  await expect(page.locator('#character-status')).toContainText('角色已保存')
  await page.reload()
  await page.locator('.character-person').filter({ hasText:'GUI 测试角色' }).click()
  await page.locator('#skill-search').fill('射击学')
  await expect(page.getByRole('button', { name:'射击学 4 级',exact:true })).toHaveAttribute('aria-pressed','true')
  await expect(page.getByRole('button', { name:'射击学 5 级',exact:true })).toHaveAttribute('aria-pressed','false')
  await menu(page,'GUI 测试角色'); await page.getByRole('menuitem',{ name:'修改名称',exact:true }).click()
  await page.getByRole('textbox',{ name:'角色名称',exact:true }).fill('已改名 GUI')
  await page.getByRole('button',{ name:'保存',exact:true }).click()
  await menu(page,'已改名 GUI'); await page.getByRole('menuitem',{ name:'创建副本',exact:true }).click()
  await page.getByRole('button',{ name:'复制',exact:true }).click()
  await page.getByRole('button',{ name:'全部 V',exact:true }).click()
  await page.getByRole('button',{ name:'保存修改',exact:true }).click()
  await expect(page.locator('#character-skill-count')).toHaveText('505 项已学技能')
  await menu(page,'已改名 GUI · 副本'); await page.getByRole('menuitem',{ name:'删除角色',exact:true }).click()
  await page.getByRole('button',{ name:'删除角色',exact:true }).click()
  await expect(page.locator('.character-person')).toHaveCount(3)
  await page.locator('.character-person').filter({ hasText:'无技能' }).click()
  await expect(page.locator('#character-skill-count')).toHaveText('0 项已学技能')
  expect(await page.evaluate(() => [localStorage.getItem('fitlab-pilot-avatars'),localStorage.getItem('fitlab-character-draft')])).toEqual(['legacy-sentinel','legacy-sentinel'])
})

test('dirty guard cancels navigation, discarded edits do not persist, tabs and SSO stay truthful', async ({ page }) => {
  await newCharacter(page,'未保存')
  await page.getByRole('link',{ name:'装配库',exact:true }).click()
  await expect(page.getByRole('dialog')).toContainText('未保存的修改')
  await page.getByRole('button',{ name:'取消',exact:true }).click()
  await expect(page.locator('#characters-page')).toBeVisible()
  await page.getByRole('tab',{ name:'脑插与增效剂',exact:true }).click()
  await page.getByRole('button',{ name:'放弃修改',exact:true }).click()
  await expect(page.locator('#plans-panel')).toContainText('暂不可用')
  await page.getByRole('tab',{ name:'角色技能',exact:true }).click()
  await expect(page.locator('#skills-panel')).toBeVisible()
  await page.getByRole('tab',{ name:'角色技能',exact:true }).focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('tab',{ name:'脑插与增效剂',exact:true })).toBeFocused()
  await expect(page.locator('#plans-panel')).toBeVisible()
  await page.keyboard.press('Home')
  await expect(page.getByRole('tab',{ name:'角色技能',exact:true })).toBeFocused()
  await expect(page.locator('.character-person')).toHaveCount(2)
  await page.getByRole('button',{ name:'新增角色或文件夹' }).click()
  await page.getByRole('menuitem',{ name:'从 EVE 官网导入',exact:true }).click()
  await expect(page.locator('#character-status')).toContainText('Host 认证技能契约（#39）')
  expect(await page.evaluate(key => localStorage.getItem(key),CHARACTER_KEY)).toBeNull()
})

test('folders persist and deleting a folder keeps custom characters', async ({ page }) => {
  await newCharacter(page,'文件夹角色'); await page.getByRole('button',{name:'保存修改',exact:true}).click()
  await page.getByRole('button',{name:'新增角色或文件夹'}).click()
  await page.getByRole('menuitem',{name:'新建文件夹',exact:true}).click()
  await page.getByRole('textbox',{name:'角色名称',exact:true}).fill('测试文件夹')
  await page.getByRole('button',{name:'创建',exact:true}).click()
  await menu(page,'文件夹角色'); await page.getByRole('menuitem',{name:'移到 测试文件夹',exact:true}).click()
  await page.reload()
  await expect(page.locator('.character-folder').filter({hasText:'测试文件夹'})).toContainText('文件夹角色')
  await page.getByRole('button',{name:'删除文件夹',exact:true}).click()
  await page.getByRole('dialog').getByRole('button',{name:'确定',exact:true}).click()
  await expect(page.locator('.character-root')).toContainText('文件夹角色')
})

for (const raw of ['{bad json', '{"characters":[],"folders":null}']) {
  test(`corrupt character storage blocks folder and character writes without replacing the source: ${raw}`, async ({ page }) => {
    await page.evaluate(({ key, raw }) => localStorage.setItem(key,raw), { key: CHARACTER_KEY, raw })
    await page.reload()
    await expect(page.locator('.character-person')).toHaveCount(2)
    await expect(page.locator('#character-storage-error')).toHaveAttribute('role','alert')
    await expect(page.locator('#character-storage-error')).toContainText('角色库内容损坏')
    await page.getByRole('button',{name:'新增角色或文件夹'}).click()
    await page.getByRole('menuitem',{name:'新建文件夹',exact:true}).click()
    await page.getByRole('textbox',{name:'角色名称',exact:true}).fill('不得覆盖原内容')
    await page.getByRole('button',{name:'创建',exact:true}).click()
    await expect(page.locator('#character-status')).toContainText('角色保存失败')
    await expect(page.locator('.character-folder')).toHaveCount(1)
    expect(await page.evaluate(key => localStorage.getItem(key),CHARACTER_KEY)).toBe(raw)
    await page.locator('.character-person').filter({hasText:'全技能 V'}).click()
    await expect(page.locator('#character-storage-error')).toContainText('角色库内容损坏')
    await newCharacter(page,'内存中的修改')
    await page.getByRole('button',{name:'保存修改',exact:true}).click()
    await expect(page.locator('#character-status')).toContainText('角色保存失败')
    await expect(page.locator('.character-edit-footer')).toContainText('内存中的修改')
    await expect(page.locator('.character-person')).toHaveCount(2)
    expect(await page.evaluate(key => localStorage.getItem(key),CHARACTER_KEY)).toBe(raw)
    expect(await page.evaluate(() => {
      const event = new Event('beforeunload',{cancelable:true})
      window.dispatchEvent(event)
      return event.defaultPrevented
    })).toBe(true)
  })
}

test('quota-blocked readable GUI storage does not produce a false saved state', async ({ page }) => {
  await expect(page.locator('#character-storage-error')).toHaveCount(0)
  expect(await page.evaluate(key => localStorage.getItem(key),CHARACTER_KEY)).toBeNull()
  await page.evaluate(key => {
    const storage = localStorage, set = Storage.prototype.setItem
    Storage.prototype.setItem = function (name, value) {
      if (this === storage && name === key) throw new DOMException('synthetic library quota', 'QuotaExceededError')
      return set.call(this, name, value)
    }
  }, CHARACTER_KEY)
  await newCharacter(page,'不能保存')
  await page.getByRole('button',{name:'保存修改',exact:true}).click()
  await expect(page.locator('#character-status')).toContainText('角色保存失败')
  await expect(page.locator('.character-edit-footer')).toContainText('不能保存')
  await expect(page.locator('.character-person')).toHaveCount(2)
  expect(await page.evaluate(key => localStorage.getItem(key),CHARACTER_KEY)).toBeNull()
})

test('corruption discovered while saving retains the dirty draft and a persistent read error', async ({ page }) => {
  await newCharacter(page,'保留草稿')
  const raw = '{corrupt after mount'
  await page.evaluate(({ key, raw }) => localStorage.setItem(key,raw), { key: CHARACTER_KEY, raw })
  await page.getByRole('button',{name:'保存修改',exact:true}).click()
  await expect(page.locator('#character-storage-error')).toContainText('角色库内容损坏')
  await expect(page.locator('#character-status')).toContainText('角色保存失败')
  await expect(page.locator('.character-edit-footer')).toContainText('保留草稿')
  expect(await page.evaluate(key => localStorage.getItem(key),CHARACTER_KEY)).toBe(raw)
})

test('roster copy/paste preserves profiles without using the personal clipboard or legacy format', async ({ page }) => {
  await page.locator('.character-person').filter({hasText:'全技能 V'}).click()
  const payload = await page.locator('#character-list').evaluate(el => {
    const data = new DataTransfer()
    el.dispatchEvent(new ClipboardEvent('copy',{bubbles:true,cancelable:true,clipboardData:data}))
    return data.getData('text/plain')
  })
  expect(JSON.parse(payload)).toEqual({format:'newfitlab-gui-character',version:1,name:'全技能 V · 模拟角色',profile:{defaultLevel:5,levels:{}}})
  await page.locator('#character-list').evaluate((el,text) => {
    const data = new DataTransfer(); data.setData('text/plain',text)
    el.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:data}))
  },payload)
  await expect(page.locator('#character-status')).toContainText('已粘贴')
  await expect(page.locator('.character-edit-footer')).toHaveCount(0)
  await expect(page.locator('.character-person')).toHaveCount(3)
  await expect(page.locator('#character-skill-count')).toHaveText('505 项已学技能')
})

test('throwing storage acquisition leaves character navigation and drafts usable', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window,'localStorage',{get:() => { throw new Error('denied') }}))
  const errors: string[] = []; page.on('pageerror',error => errors.push(error.message))
  await page.reload()
  await expect(page.locator('.character-person')).toHaveCount(2)
  await expect(page.locator('#character-storage-error')).toContainText('无法读取角色库')
  await newCharacter(page,'内存中的角色')
  await page.getByRole('button',{name:'保存修改',exact:true}).click()
  await expect(page.locator('#character-status')).toContainText('角色保存失败')
  await expect(page.locator('.character-edit-footer')).toContainText('内存中的角色')
  expect(errors).toEqual([])
})

test('canonical copy truncation, opaque pasted names and Escape retain the saved character', async ({ page }) => {
  const name = 'Opaque {name} $& ' + 'x'.repeat(63)
  expect(name).toHaveLength(80)
  await newCharacter(page, name)
  await page.locator('#character-save').click()
  await menu(page, name); await page.getByRole('menuitem', { name: '创建副本', exact: true }).click()
  await expect(page.locator('.character-action-dialog input')).toHaveValue((name + ' · 副本').slice(0, 80))
  await page.locator('.character-action-dialog input').press('Escape')
  await expect(page.locator('.character-edit-footer')).toHaveCount(0)
  const payload = JSON.stringify({ format: 'newfitlab-gui-character', version: 1, name, profile: { defaultLevel: 5, levels: { 3300: 0 } } })
  await page.locator('#character-list').evaluate((el, text) => {
    const data = new DataTransfer(); data.setData('text/plain', text)
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  }, payload)
  const pastedName = name.slice(0, 80 - ' · 副本'.length) + ' · 副本'
  await expect(page.locator('#character-status')).toHaveText(t('zh-CN', 'characters.pasted', { name: pastedName }))
  await expect(page.locator('.character-edit-footer')).toHaveCount(0)
  const saved = JSON.parse((await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY))!)
  expect(saved.characters.map((c: { name: string }) => c.name)).toEqual([name, pastedName])
  expect(saved.characters[1].profile).toEqual({ defaultLevel: 5, levels: { 3300: 0 } })
})

test('a persisted empty library remains writable, unlike corrupt data', async ({ page }) => {
  await page.evaluate(key => localStorage.setItem(key, JSON.stringify({ characters: [], folders: [] })), CHARACTER_KEY)
  await page.reload()
  await expect(page.locator('#character-storage-error')).toHaveCount(0)
  await newCharacter(page, 'First synthetic character')
  await page.getByRole('button', { name: '保存修改', exact: true }).click()
  await expect(page.locator('.character-edit-footer')).toHaveCount(0)
  await page.reload()
  await expect(page.locator('.character-person')).toHaveCount(3)
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).characters[0].name, CHARACTER_KEY)).toBe('First synthetic character')
})

const mutations = ['rename', 'remove', 'move', 'rename-folder', 'remove-folder', 'edit', 'copy', 'paste'] as const
for (const failure of ['corrupt', 'unavailable'] as const) for (const mutation of mutations) {
  test(`character ${mutation} refuses ${failure} storage discovered after loading`, async ({ page }) => {
    const seed = JSON.stringify({ folders: [{ id: 'source', name: 'Source' }, { id: 'target', name: 'Target' }], characters: [
      { id: 'synthetic', name: 'Synthetic character', folder: 'source', profile: { defaultLevel: 0, levels: { 3300: 3 } } },
    ] })
    await page.evaluate(({ key, seed }) => localStorage.setItem(key, seed), { key: CHARACTER_KEY, seed })
    await page.reload()
    await expect(page.locator('[data-id="synthetic"]')).toBeVisible()
    const original = failure === 'corrupt' ? '{corrupt after initial read' : seed
    await page.evaluate(({ key, original, failure }) => {
      localStorage.setItem(key, original)
      const get = Storage.prototype.getItem, set = Storage.prototype.setItem
      let writes = 0
      Storage.prototype.getItem = function (name) {
        if (name === key && failure === 'unavailable') throw new DOMException('synthetic denial', 'SecurityError')
        return get.call(this, name)
      }
      Storage.prototype.setItem = function (name, value) { if (name === key) writes++; return set.call(this, name, value) }
      // Test-only retained accessor bypasses our denied getter to inspect the exact source.
      Object.assign(window, { characterStorageSnapshot: () => ({ raw: get.call(localStorage, key), writes }) })
    }, { key: CHARACTER_KEY, original, failure })
    if (mutation === 'rename-folder' || mutation === 'remove-folder') {
      const folder = page.locator('.character-folder').filter({ hasText: 'Source' })
      await folder.getByRole('button', { name: mutation === 'rename-folder' ? '重命名文件夹' : '删除文件夹', exact: true }).click()
      if (mutation === 'rename-folder') await page.getByRole('textbox', { name: '角色名称', exact: true }).fill('Must not persist')
      await page.getByRole('dialog').getByRole('button', { name: '确定', exact: true }).click()
    } else if (mutation === 'paste') {
      await page.locator('#character-list').evaluate(el => {
        const data = new DataTransfer()
        data.setData('text/plain', JSON.stringify({ format: 'newfitlab-gui-character', version: 1,
          name: 'Synthetic paste', profile: { defaultLevel: 0, levels: {} } }))
        el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
      })
    } else {
      await menu(page, 'Synthetic character')
      const labels = { rename: '修改名称', remove: '删除角色', move: '移到 Target', edit: '编辑角色', copy: '创建副本' }
      await page.getByRole('menuitem', { name: labels[mutation], exact: true }).click()
      if (mutation === 'rename' || mutation === 'copy') {
        await page.getByRole('textbox', { name: '角色名称', exact: true }).fill('Must not persist')
        await page.getByRole('dialog').getByRole('button', { name: mutation === 'rename' ? '保存' : '复制', exact: true }).click()
      } else if (mutation === 'remove') await page.getByRole('dialog').getByRole('button', { name: '删除角色', exact: true }).click()
      if (mutation === 'edit') await page.getByRole('button', { name: '全部未学习', exact: true }).click()
      if (mutation === 'edit' || mutation === 'copy') await page.getByRole('button', { name: '保存修改', exact: true }).click()
    }
    await expect(page.locator('#character-storage-error')).toContainText(failure === 'corrupt' ? '角色库内容损坏' : '无法读取角色库')
    await expect(page.locator('#character-status')).toContainText('角色保存失败')
    await expect(page.locator('.character-person')).toHaveCount(3)
    await expect(page.locator('.character-folder').filter({ hasText: 'Source' })).toContainText('Synthetic character')
    await expect(page.locator('.character-folder').filter({ hasText: 'Target' })).toBeVisible()
    expect(await page.evaluate(() => (window as unknown as { characterStorageSnapshot(): { raw: string; writes: number } }).characterStorageSnapshot()))
      .toEqual({ raw: original, writes: 0 })
    if (mutation === 'paste') {
      // Immediate Paste rejects before replacing the saved selection or manufacturing a dirty saved copy.
      await expect(page.locator('.character-edit-footer')).toHaveCount(0)
      expect(await page.evaluate(() => {
        const event = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented
      })).toBe(false)
    } else if (['edit', 'copy'].includes(mutation)) {
      await expect(page.locator('.character-edit-footer')).toBeVisible()
      expect(await page.evaluate(() => {
        const event = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented
      })).toBe(true)
    }
  })
}

test('retained read error translates without retrying storage or clearing its write block', async ({ page }) => {
  await page.evaluate(key => localStorage.setItem(key, '{synthetic corrupt'), CHARACTER_KEY)
  await page.reload()
  await expect(page.locator('#character-storage-error')).toBeVisible()
  // External recovery alone must not silently authorize this page's stale in-memory state.
  await page.evaluate(key => {
    localStorage.setItem(key, JSON.stringify({ characters: [], folders: [] }))
    const get = Storage.prototype.getItem
    let reads = 0
    Storage.prototype.getItem = function (name) { if (name === key) reads++; return get.call(this, name) }
    Object.assign(window, { retainedCharacterSnapshot: () => ({ reads, raw: get.call(localStorage, key) }) })
  }, CHARACTER_KEY)
  for (const locale of ['en', 'ja', 'de', 'ru', 'fr', 'zh-TW', 'zh-CN'] as Language[]) {
    await page.locator('.utility-navigation a[aria-haspopup="dialog"]').first().click()
    await page.locator('#settings-language').selectOption(locale)
    await page.keyboard.press('Escape')
    await page.evaluate(() => { location.hash = '#characters' })
    await expect(page.locator('#character-storage-error')).toHaveText(t(locale, 'characters.libraryCorrupt'))
  }
  await newCharacter(page, 'Still blocked after external recovery')
  await page.getByRole('button', { name: '保存修改', exact: true }).click()
  await expect(page.locator('#character-status')).toContainText('角色保存失败')
  await expect(page.locator('.character-person')).toHaveCount(2)
  expect(await page.evaluate(() => (window as unknown as { retainedCharacterSnapshot(): { reads: number; raw: string } }).retainedCharacterSnapshot()))
    .toEqual({ reads: 0, raw: '{"characters":[],"folders":[]}' })
})
