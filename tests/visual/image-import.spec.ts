import { expect, test, type Page } from '@playwright/test'
import { fittingImage } from '../helpers/fitting-images'
import type { PersonalFit } from '../../src/lib/library/personal.svelte'
import type { FitInput } from '../../src/lib/engine/types'
import { catalogs } from '../../src/lib/i18n/keyed/messages'

type Harness = {
  writes: PersonalFit[]
  saved: PersonalFit[]
  requests: FitInput[]
  fail: boolean
  hold: boolean
  release?: () => void
}
declare global { interface Window { imageTest: Harness } }

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'New renderer only; synthetic local storage and calculation')
  await page.addInitScript(() => {
    localStorage.setItem('fitlab-language', 'zh-CN')
    localStorage.setItem('newfitlab.gui.characters.v1', JSON.stringify({
      characters: [{ id: 'local', name: 'Local <Pilot>', folder: '', profile: { defaultLevel: 2, levels: { 3300: 4, 3301: 0 } } }],
      folders: [],
    }))
    const h: Harness = window.imageTest = { writes: [], saved: [], requests: [], fail: false, hold: false }
    const list = async () => ({ ok: true, library: { version: 1, fits: structuredClone(h.saved), selectedId: null } })
    Object.assign(window, { fitlabPersonalFits: {
      list, select: list,
      save: async (record: PersonalFit) => {
        h.writes.push(structuredClone(record))
        if (h.hold) await new Promise<void>(resolve => { h.release = resolve })
        if (h.fail) return { ok: false, code: 'LIBRARY_IO' }
        h.saved.push(structuredClone(record))
        return list()
      },
    } })
  })
  await page.goto('/#library')
  await page.locator('#import-fit-image').waitFor()
  await page.evaluate(async () => {
    const store = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ store)
    await workbench.newPersonal(587, 'Unrelated unsaved fit')
    // Synthetic adapter doubles only, never evidence of real Host support.
    const catalog = '/src/lib/catalog/adapter.ts', client = '/src/lib/engine/client.ts'
    const { defaultCatalogClient } = await import(/* @vite-ignore */ catalog)
    const { defaultEngineClient } = await import(/* @vite-ignore */ client)
    Object.assign(defaultCatalogClient, {
      source: 'engine',
      type: async (typeId: number) => ({ status: 'available', value: { typeId, name: String(typeId), englishName: String(typeId), groupId: 1, path: [] } }),
    })
    defaultEngineClient.evaluateFit = async (input: FitInput) => {
      window.imageTest.requests.push(structuredClone(input))
      return { schemaVersion: 'fit-eval-v1', stats: { 'dps.total': 3 }, items: {}, unsupported: [],
        issues: [{ severity: 'warning', code: 'TEST_REPORT', message: 'Synthetic issue', path: null }] }
    }
  })
})

const dialog = (page: Page) => page.locator('#image-import-dialog[open]')
async function snapshot(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench: w } = await import(/* @vite-ignore */ path)
    return JSON.stringify([w.snapshot(), w.past, w.future, w.dirty, w.draftGeneration, w.revision, w.baseline])
  })
}

test('local multipart chooser, duplicate paste, supplemental drop and explicit independent retry', async ({ page }) => {
  const before = await snapshot(page)
  const [a, b] = await Promise.all([fittingImage(page, 0), fittingImage(page, 1)])
  await page.locator('#import-fit-image').click()
  const modal = dialog(page), status = modal.getByRole('status'), select = modal.getByRole('combobox')
  const input = modal.locator('input'), save = modal.getByRole('button', { name: '导入为新装配' })
  await input.setInputFiles(Array.from({ length: 25 }, () => a))
  await expect(status).toHaveText(catalogs['zh-CN']['imageImport.batch'])
  await input.setInputFiles({ ...a, buffer: Buffer.from('not image data') })
  await expect(status).toHaveText(catalogs['zh-CN']['imageImport.imageError'])
  await input.setInputFiles(a)
  await expect(status).toContainText('1/2')
  for (const kind of ['text', 'paste', 'drop'] as const) {
    const prevented = await modal.evaluate((node, { kind, payload }) => {
      const data = new DataTransfer()
      if (kind === 'text') data.setData('text/plain', 'EVFB:irrelevant')
      else data.items.add(new File([Uint8Array.from(atob(payload), c => c.charCodeAt(0))], 'clip.png', { type: 'image/png' }))
      const event = kind === 'drop' ? new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data })
        : new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data })
      return !node.dispatchEvent(event)
    }, { kind, payload: (kind === 'drop' ? b : a).buffer.toString('base64') })
    expect(prevented).toBe(kind !== 'text')
    if (kind === 'paste') {
      await expect(select).toBeEnabled()
      await expect(status).toContainText('1/2')
    }
  }
  await expect(modal.locator('.image-import-summary b')).toBeVisible()
  await expect(select).toHaveValue('')
  await expect(save).toBeDisabled()
  await select.selectOption('local')
  await expect(modal).toContainText('Synthetic issue')
  await expect(save).toBeEnabled()
  expect(await snapshot(page)).toBe(before)
  expect(await page.evaluate(() => window.imageTest.writes)).toEqual([])
  await page.evaluate(() => { window.imageTest.fail = true })
  await save.click()
  await expect(status).toContainText('LIBRARY_IO')
  await expect(select).toHaveValue('local')
  await page.evaluate(() => { window.imageTest.fail = false })
  await save.click()
  await expect(modal).not.toBeVisible()
  const { writes, saved } = await page.evaluate(() => window.imageTest)
  expect(writes).toHaveLength(2)
  expect(writes[0]).toEqual(writes[1])
  expect(saved).toHaveLength(1)
  expect(saved[0]).toMatchObject({ characterId: 'local', characterName: 'Local <Pilot>',
    request: { hullTypeId: 587, skills: { defaultLevel: 2, levels: { 3300: 4, 3301: 0 } } },
    share: { format: 'EVF2', levels: { 3300: 0, 3301: 5 } } })
  await expect(page.locator(`[data-fit-id="${saved[0]!.id}"]`)).toContainText('Local <Pilot>')
  await expect(page).toHaveURL(/#library$/)
  expect(await snapshot(page)).toBe(before)
})

test('Reset forgets accumulated parts; Escape retires the view but not its issued write', async ({ page }) => {
  const a = await fittingImage(page, 0), b = await fittingImage(page, 1)
  const opener = page.locator('#import-fit-image')
  await opener.click()
  const modal = dialog(page), input = modal.locator('input'), status = modal.getByRole('status')
  await input.setInputFiles(a)
  await expect(status).toContainText('1/2')
  await modal.getByRole('button', { name: '重置' }).click()
  await expect(input).toHaveValue('')
  await input.setInputFiles(b)
  await expect(status).toContainText('1/2')
  await input.setInputFiles(a)
  await expect(modal.locator('.image-import-summary b')).toBeVisible()
  await modal.locator('select').selectOption('none')
  await page.evaluate(() => { window.imageTest.hold = true })
  const save = modal.getByRole('button', { name: '导入为新装配' })
  await save.click()
  await expect(save).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(opener).toBeFocused()
  await opener.click()
  await expect(modal.locator('select')).toHaveValue('')
  await page.evaluate(() => window.imageTest.release!())
  await expect.poll(() => page.evaluate(() => window.imageTest.saved.length)).toBe(1)
  await expect(modal).toBeVisible()
  await expect(status).toBeEmpty()
  await expect(save).toBeDisabled()
  await input.setInputFiles(await fittingImage(page, 2))
  await expect(status).toHaveText(catalogs['zh-CN']['share.limitFingerprint'])
  await modal.locator('select').selectOption('none')
  await expect(save).toBeDisabled()
  await expect(status).toHaveText(catalogs['zh-CN']['share.limitFingerprint'])
})
