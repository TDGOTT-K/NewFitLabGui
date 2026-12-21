import { openCodeImport } from '../helpers/share-import'
import { expect, test, type Page } from '@playwright/test'
import codes from '../../src/lib/share/fixtures.json' with { type: 'json' }
import fixture from '../../reference/fixture.json' with { type: 'json' }
import { catalogs } from '../../src/lib/i18n/keyed/messages'

const KEY = 'newfitlab.gui.fixture-drafts.v1'
async function state(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    return JSON.parse(JSON.stringify({ fit: workbench.fit, fitting: workbench.fitting, input: workbench.input }))
  })
}
test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'GUI share-code interactions only')
  await page.goto('/#library')
})
for (const key of ['evfl1', 'evf2', 'evf3', 'evf4'] as const) test(`preview and import ${key} into a separate GUI draft, undo/redo without writes`, async ({ page }) => {
  await page.locator('.library-row').click()
  // Opening now awaits the guarded boundary. Capture the persistence baseline
  // only after the workbench has mounted and acknowledged its normal retention.
  await expect(page.locator('#save')).toHaveText(catalogs['zh-CN']['workbenchTitle.retainedDraft'])
  const saved = await page.evaluate(key => localStorage.getItem(key), KEY)
  await page.getByRole('link', { name: '← 装配库', exact: true }).click()
  await openCodeImport(page)
  const dialog = page.getByRole('dialog', { name: '导入分享码' })
  await expect(dialog.getByRole('textbox', { name: '分享码' })).toBeFocused()
  await dialog.getByRole('textbox', { name: '分享码' }).fill(codes[key].join('\n'))
  await dialog.getByRole('button', { name: '解析分享码', exact: true }).click()
  await expect(dialog.getByLabel('分享码预览')).toContainText(fixture.fits[0]!.name)
  expect((await state(page)).input.modules).toEqual([])
  await dialog.getByRole('button', { name: '导入为本窗口新草稿' }).click()
  await expect(page).toHaveURL(/#fitting$/)
  await expect(page.locator('#save')).toHaveText('导入草稿 · 仅本窗口')
  const imported = await state(page)
  expect(imported.fit.id).toMatch(/^gui-share-/)
  expect(imported.fit).not.toHaveProperty('revision')
  expect(imported.input.modules).toEqual([{ rack: 'high', index: 0, typeId: 455, chargeTypeId: 247, state: 'overload' }])
  expect(imported.input.skills.levels).toEqual(key === 'evf4' ? {} : { 3300: 0, 3301: 5 })
  expect(imported.fitting.share.format.toLowerCase()).toBe(key)
  await page.locator('#save-fit').click()
  await expect(page.locator('#message')).toContainText('全部便携字段仅保留于本窗口')
  expect(await page.evaluate(key => localStorage.getItem(key), KEY)).toBe(saved)
  await page.locator('#undo').click()
  expect((await state(page)).input.modules).toEqual([])
  await page.locator('#redo').click()
  expect((await state(page)).fitting.share).toEqual(imported.fitting.share)
  if (key === 'evf4') await expect(page.locator('.inspector')).toContainText('规则指纹未验证')
  await page.getByRole('link', { name: '← 装配库', exact: true }).click()
  await expect(page.locator('.library-row')).toContainText(fixture.fits[0]!.name)
  page.once('dialog', dialog => dialog.accept()) // Explicitly leave the window-only imported draft.
  await page.reload(); await page.locator('.library-row').click()
  expect((await state(page)).input.modules).toEqual([])
})
test('malformed code never imports; changing text invalidates preview; cancel restores focus', async ({ page }) => {
  await openCodeImport(page)
  const dialog = page.getByRole('dialog', { name: '导入分享码' }), input = dialog.getByRole('textbox', { name: '分享码' })
  await input.fill(codes.evf2.join('\n')); await dialog.getByRole('button', { name: '解析分享码', exact: true }).click()
  await expect(dialog.getByRole('button', { name: '导入为本窗口新草稿' })).toBeVisible()
  await input.fill('EVF4:broken')
  await expect(dialog.getByRole('button', { name: '导入为本窗口新草稿' })).toHaveCount(0)
  await dialog.getByRole('button', { name: '解析分享码', exact: true }).click()
  await expect(dialog.getByRole('status')).toContainText('无效')
  expect((await state(page)).input.modules).toEqual([])
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-library-filter="h:587"]')).toBeFocused()
})
test('extended import retains portable inputs, blocks partial engine evaluation and refuses export', async ({ page }) => {
  await openCodeImport(page)
  const dialog = page.getByRole('dialog', { name: '导入分享码' })
  await dialog.getByRole('textbox', { name: '分享码' }).fill(codes.extended3.join('\n'))
  await dialog.getByRole('button', { name: '解析分享码', exact: true }).click()
  await expect(dialog).toContainText('当前 Host 无法表达')
  // Count evaluation calls after import only: incomplete projections must never reach a live client.
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    workbench.engineClient = { evaluateFit: async () => { throw new Error('Unexpected partial evaluation') } }
  })
  await dialog.getByRole('button', { name: '导入为本窗口新草稿' }).click()
  await expect(page.locator('.inspector')).toContainText('当前 Host 无法表达')
  expect((await state(page)).fitting.share.slots[0].loadedCharges).toBe(0)
  await page.locator('#export-fit').click()
  const exported = page.getByRole('dialog', { name: '导出 EVF2 分享码' })
  await expect(exported.getByRole('status')).toContainText('不会降级或丢弃数据')
  await expect(exported.getByRole('textbox', { name: '分享码' })).toHaveValue('')
  await page.keyboard.press('Escape')
  const before = await state(page)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    workbench.removeEquipment({ rack: 'high', index: 0 })
  })
  await expect(page.locator('#message')).toContainText('便携字段未修改')
  expect(await state(page)).toEqual(before)
  await page.getByRole('button', { name: '编辑装配名称' }).click()
  await page.getByRole('textbox', { name: '装配名称', exact: true }).fill('导入名称编辑')
  await page.getByRole('textbox', { name: '装配名称', exact: true }).press('Enter')
  await expect(page.locator('#editor-page h1')).toHaveText('导入名称编辑')
  await page.locator('#undo').click()
  expect((await state(page)).fitting.share).toEqual(before.fitting.share)
})
test('explicit EVF2 export reimports in both themes and clipboard is not required', async ({ page }) => {
  await page.getByRole('button', { name: '☼ 日间', exact: true }).click()
  await page.locator('.library-row').click(); await page.locator('#export-fit').click()
  const exported = page.getByRole('dialog', { name: '导出 EVF2 分享码' }), input = exported.getByRole('textbox', { name: '分享码' })
  await expect(input).toHaveValue(/^EVFB:/)
  const value = await input.inputValue()
  await page.keyboard.press('Escape'); await page.getByRole('link', { name: '← 装配库', exact: true }).click()
  await openCodeImport(page)
  const dialog = page.getByRole('dialog', { name: '导入分享码' })
  await dialog.getByRole('textbox', { name: '分享码' }).fill(value)
  await dialog.getByRole('button', { name: '解析分享码', exact: true }).click()
  await expect(dialog.getByRole('status')).toContainText('EVF2')
  await dialog.getByRole('button', { name: '导入为本窗口新草稿' }).click()
  await expect(page.locator('html')).toHaveClass(/light/)
  await expect(page.locator('#editor-page h1')).toHaveText(fixture.fits[0]!.name)
})
