import { expect, test, type Page } from '@playwright/test'
import codes from '../../src/lib/share/fixtures.json' with { type: 'json' }

type Harness = { writes: number; evaluations: number; fail: boolean; release?: () => void; saved: unknown[] }
const errors = new WeakMap<Page, string[]>()
test.beforeEach(({ page }, info) => {
  test.skip(info.project.name !== 'new', 'Synthetic import ownership regression, not native/Host evidence')
  const messages: string[] = []; errors.set(page, messages)
  page.on('pageerror', error => messages.push(error.message))
})
test.afterEach(({ page }) => expect(errors.get(page)).toEqual([]))

async function start(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('fitlab-language', 'zh-CN')
    const state: Harness = { writes: 0, evaluations: 0, fail: false, saved: [] }
    Object.assign(window, { importLifecycleTest: state, fitlabPersonalFits: {
      list: async () => ({ ok: true, library: { version: 1, fits: [], selectedId: null } }),
      save: async (fit: unknown) => {
        state.writes++
        await new Promise<void>(resolve => { state.release = resolve })
        if (state.fail) return { ok: false, code: 'LIBRARY_IO' }
        state.saved.push(structuredClone(fit))
        return { ok: true, library: { version: 1, fits: state.saved, selectedId: null } }
      },
      select: async () => ({ ok: true, library: { version: 1, fits: state.saved, selectedId: null } }),
      delete: async () => ({ ok: false, code: 'LIBRARY_NOT_FOUND' }),
    } })
  })
  await page.goto('/#library')
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    const state = (window as unknown as { importLifecycleTest: Harness }).importLifecycleTest
    workbench.engineClient = { evaluateFit: async () => { state.evaluations++; throw new Error('Synthetic unavailable engine') } }
  })
  await expect.poll(() => page.evaluate(() => (window as unknown as { importLifecycleTest: Harness }).importLifecycleTest.evaluations)).toBe(1)
}
async function snapshot(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    const state = (window as unknown as { importLifecycleTest: Harness }).importLifecycleTest
    return JSON.stringify({ snapshot: workbench.snapshot(), past: workbench.past, future: workbench.future,
      dirty: workbench.dirty, writes: state.writes, evaluations: state.evaluations, storage: { ...localStorage } })
  })
}
async function preview(page: Page) {
  await page.locator('#import-fit-image').click()
  const dialog = page.locator('.share-dialog[open]')
  await dialog.locator('textarea').fill(codes.evf2.join('\n'))
  await dialog.getByRole('button', { name: '解析分享码', exact: true }).click()
  await expect(dialog.locator('h3')).toBeVisible()
  return dialog
}

test('leaving Library retires pending import consent without changing draft, history, storage or computation', async ({ page }) => {
  await start(page)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    await workbench.newPersonal(587, 'Synthetic unsaved current')
  })
  const before = await snapshot(page), dialog = await preview(page)
  expect(await snapshot(page)).toBe(before)
  await dialog.getByRole('button', { name: '导入为本窗口新草稿', exact: true }).click()
  await expect(page.locator('#draft-transition-dialog')).toBeVisible()
  // Same-document navigation is possible outside the modal (e.g. browser Back).
  await page.evaluate(() => { location.hash = '#characters' })
  await expect(page.locator('.share-dialog[open]')).toHaveCount(0)
  await expect(page.locator('#draft-transition-dialog')).not.toBeVisible()
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    await workbench.resolveTransition('discard')
  })
  expect(await snapshot(page)).toBe(before)
  await expect(page).toHaveURL(/#characters$/)
})

for (const success of [true, false]) test(`closed import cannot navigate or overwrite a reopened preview after a late ${success ? 'saved' : 'failed'} receipt`, async ({ page }) => {
  await start(page)
  const dialog = await preview(page)
  await dialog.getByRole('button', { name: '导入为个人装配', exact: true }).click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { importLifecycleTest: Harness }).importLifecycleTest.writes)).toBe(1)
  await dialog.locator('.heading button').click()
  await expect(page.locator('#import-fit-image')).toBeFocused()
  const reopened = await preview(page), status = await reopened.getByRole('status').textContent()
  await page.evaluate(fail => {
    const state = (window as unknown as { importLifecycleTest: Harness }).importLifecycleTest
    state.fail = fail; state.release!()
  }, !success)
  await expect.poll(() => page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    return workbench.saving
  })).toBe(false)
  await expect(page).toHaveURL(/#library$/)
  await expect(reopened).toBeVisible()
  await expect(reopened.locator('h3')).toBeVisible()
  await expect(reopened.getByRole('status')).toHaveText(status!)
  expect(await page.evaluate(() => {
    const state = (window as unknown as { importLifecycleTest: Harness }).importLifecycleTest
    return { writes: state.writes, saved: state.saved.length }
  })).toEqual({ writes: 1, saved: success ? 1 : 0 })
})

for (const success of [true, false]) test(`route cancellation while saving the old draft cannot revive import after a late ${success ? 'saved' : 'failed'} receipt`, async ({ page }) => {
  await start(page)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    await workbench.newPersonal(587, 'Synthetic unsaved current')
  })
  const dialog = await preview(page)
  await dialog.getByRole('button', { name: '导入为本窗口新草稿', exact: true }).click()
  await page.locator('#draft-transition-dialog [data-draft-choice="save"]').click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { importLifecycleTest: Harness }).importLifecycleTest.writes)).toBe(1)
  await page.evaluate(() => { location.hash = '#characters' })
  await expect(page.locator('.share-dialog[open]')).toHaveCount(0)
  await expect(page.locator('#draft-transition-dialog')).not.toBeVisible()
  await page.evaluate(fail => {
    const state = (window as unknown as { importLifecycleTest: Harness }).importLifecycleTest
    state.fail = fail; state.release!()
  }, !success)
  await expect.poll(() => page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    return { busy: workbench.transitionBusy, name: workbench.fit.name, imported: !!workbench.fitting.share, transition: workbench.transition }
  })).toEqual({ busy: false, name: 'Synthetic unsaved current', imported: false, transition: null })
  await expect(page).toHaveURL(/#characters$/)
  expect(await page.evaluate(() => (window as unknown as { importLifecycleTest: Harness }).importLifecycleTest.writes)).toBe(1)
})

test('consent Cancel keeps the preview and old draft; a later explicit Discard imports once with undo and no save', async ({ page }) => {
  await start(page)
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    await workbench.newPersonal(587, 'Synthetic unsaved current')
  })
  const before = await snapshot(page), dialog = await preview(page)
  const apply = dialog.getByRole('button', { name: '导入为本窗口新草稿', exact: true })
  await apply.click()
  await page.locator('#draft-transition-dialog [data-draft-choice="cancel"]').click()
  await expect(apply).toBeEnabled()
  expect(await snapshot(page)).toBe(before)
  await apply.click()
  await page.locator('#draft-transition-dialog [data-draft-choice="discard"]').click()
  await expect(page).toHaveURL(/#fitting$/)
  await expect(page.locator('.share-dialog[open]')).toHaveCount(0)
  const actual = await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    const imported = JSON.parse(JSON.stringify(workbench.fitting.share))
    workbench.undo(); const undone = workbench.fit.name
    workbench.redo()
    return { imported, undone, redone: JSON.parse(JSON.stringify(workbench.fitting.share)),
      writes: (window as unknown as { importLifecycleTest: Harness }).importLifecycleTest.writes }
  })
  expect(actual.imported.format).toBe('EVF2'); expect(actual.undone).toBe('Synthetic unsaved current')
  expect(actual.redone).toEqual(actual.imported); expect(actual.writes).toBe(0)
})

test('explicit personal import waits for its own save and navigates only after its successful receipt', async ({ page }) => {
  await start(page)
  const dialog = await preview(page)
  await dialog.getByRole('button', { name: '导入为个人装配', exact: true }).click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { importLifecycleTest: Harness }).importLifecycleTest.writes)).toBe(1)
  await expect(page).toHaveURL(/#library$/)
  await expect(dialog.getByRole('button', { name: '导入为个人装配', exact: true })).toBeDisabled()
  await page.evaluate(() => (window as unknown as { importLifecycleTest: Harness }).importLifecycleTest.release!())
  await expect(page).toHaveURL(/#fitting$/)
  await expect(page.locator('.share-dialog[open]')).toHaveCount(0)
  expect(await page.evaluate(() => {
    const state = (window as unknown as { importLifecycleTest: Harness }).importLifecycleTest
    return { writes: state.writes, saved: state.saved }
  })).toMatchObject({ writes: 1, saved: [{ share: { format: 'EVF2' } }] })
})

test('failed explicit import save remains visible and usable; Escape closes and reopens a clean preview', async ({ page }) => {
  await start(page)
  const dialog = await preview(page)
  await dialog.getByRole('button', { name: '导入为个人装配', exact: true }).click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { importLifecycleTest: Harness }).importLifecycleTest.writes)).toBe(1)
  await page.evaluate(() => {
    const state = (window as unknown as { importLifecycleTest: Harness }).importLifecycleTest
    state.fail = true; state.release!()
  })
  await expect(dialog.getByRole('status')).toContainText('LIBRARY_IO')
  await expect(dialog.getByRole('button', { name: '导入为个人装配', exact: true })).toBeEnabled()
  await expect(page).toHaveURL(/#library$/)
  await page.keyboard.press('Escape')
  await expect(page.locator('#import-fit-image')).toBeFocused()
  await page.locator('#import-fit-image').click()
  await expect(page.locator('.share-dialog[open] textarea')).toHaveValue('')
  await expect(page.locator('.share-dialog[open] section')).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { importLifecycleTest: Harness }).importLifecycleTest.writes)).toBe(1)
})
