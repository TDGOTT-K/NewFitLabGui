import { openCodeImport } from '../helpers/share-import'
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
    const path = ['舰船', '护卫舰', '标准护卫舰', '米玛塔尔']
    localStorage.setItem('fitlab.examples.library-expanded', JSON.stringify(path.map((_, i) => JSON.stringify(path.slice(0, i + 1)))))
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
  await openCodeImport(page)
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
  await expect(page.locator('[data-library-filter="h:587"]')).toBeFocused()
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
  await expect(page.locator('[data-library-filter="h:587"]')).toBeFocused()
  await openCodeImport(page)
  await expect(page.locator('.share-dialog[open] textarea')).toHaveValue('')
  await expect(page.locator('.share-dialog[open] section')).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { importLifecycleTest: Harness }).importLifecycleTest.writes)).toBe(1)
})

for (const boundary of ['reset', 'close', 'Escape', 'route'] as const) {
  for (const success of [true, false]) test(boundary + ' retires a pending decoder before its late ' + (success ? 'success' : 'failure'), async ({ page }) => {
    await start(page)
    const before = await snapshot(page)
    // Delay one real EVF2 checksum, not the parser/admission rules. The next
    // preview decodes normally while the retired operation is still pending.
    await page.evaluate(() => {
      const digest = crypto.subtle.digest.bind(crypto.subtle)
      let first = true
      const state = { release: (_success: boolean) => {}, settled: false }
      Object.assign(window, { delayedShareChecksum: state })
      crypto.subtle.digest = async (algorithm, data) => {
        if (!first) return digest(algorithm, data)
        first = false
        try {
          await new Promise<void>((resolve, reject) => {
            state.release = ok => ok ? resolve() : reject(new Error('Synthetic checksum failure'))
          })
          return await digest(algorithm, data)
        } finally { state.settled = true }
      }
    })
    await openCodeImport(page)
    let dialog = page.locator('.share-dialog[open]')
    await dialog.locator('textarea').fill(codes.evf2.join('\n'))
    await dialog.getByRole('button', { name: '解析分享码', exact: true }).click()
    await expect(dialog.getByRole('button', { name: '解析分享码', exact: true })).toBeDisabled()
    if (boundary === 'reset') {
      await dialog.locator('textarea').fill('EVF4:broken')
      await expect(dialog.locator('section')).toHaveCount(0)
      await dialog.locator('textarea').fill(codes.evf2.join('\n'))
      await dialog.getByRole('button', { name: '解析分享码', exact: true }).click()
      await expect(dialog.locator('h3')).toBeVisible()
    } else {
      if (boundary === 'close') await dialog.locator('.heading button').click()
      else if (boundary === 'Escape') await page.keyboard.press('Escape')
      else await page.evaluate(() => { location.hash = '#characters' })
      await expect(page.locator('.share-dialog[open]')).toHaveCount(0)
      if (boundary === 'route') {
        await page.evaluate(() => { location.hash = '#library' })
        await expect(page.locator('#import-fit-image')).toBeVisible()
      }
      dialog = await preview(page)
    }
    const status = await dialog.getByRole('status').textContent()
    await page.evaluate(ok => {
      const state = (window as unknown as { delayedShareChecksum: { release: (ok: boolean) => void } }).delayedShareChecksum
      state.release(ok)
    }, success)
    await expect.poll(() => page.evaluate(() =>
      (window as unknown as { delayedShareChecksum: { settled: boolean } }).delayedShareChecksum.settled)).toBe(true)
    await expect(dialog.getByRole('status')).toHaveText(status!)
    await expect(dialog.locator('h3')).toBeVisible()
    await expect(dialog.getByRole('button', { name: '导入为本窗口新草稿', exact: true })).toBeEnabled()
    expect(await snapshot(page)).toBe(before)
  })
}

test('unmount retires only its own pending consent and leaves a remounted dialog usable', async ({ page }) => {
  await start(page)
  await page.evaluate(async () => {
    const storePath = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ storePath)
    await workbench.newPersonal(587, 'Synthetic unsaved current')
    // Mount/unmount must share the application's Vite-optimized runtime. A raw
    // node_modules import creates a second lifecycle registry and cannot unmount it.
    const entry = await (await fetch('/src/main.ts')).text()
    const sveltePath = /from ["']([^"']+\/svelte\.js[^"']*)["']/.exec(entry)?.[1]
    if (!sveltePath) throw new Error('Application Svelte runtime not found')
    const componentPath = '/src/lib/ui/ShareDialog.svelte'
    const { mount, unmount } = await import(/* @vite-ignore */ sveltePath)
    const { default: ShareDialog } = await import(/* @vite-ignore */ componentPath)
    const target = document.createElement('div'); document.body.append(target)
    let component = mount(ShareDialog, { target, props: { open: true } })
    Object.assign(window, { remountShare: async () => {
      await unmount(component)
      component = mount(ShareDialog, { target, props: { open: true } })
    } })
  })
  const before = await snapshot(page), dialog = page.locator('.share-dialog[open]')
  await dialog.locator('textarea').fill(codes.evf2.join('\n'))
  await dialog.getByRole('button', { name: '解析分享码', exact: true }).click()
  await expect(dialog.locator('h3')).toBeVisible()
  await dialog.getByRole('button', { name: '导入为本窗口新草稿', exact: true }).click()
  await expect(page.locator('#draft-transition-dialog')).toBeVisible()
  await page.evaluate(async () => {
    await (window as unknown as { remountShare: () => Promise<void> }).remountShare()
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    await workbench.resolveTransition('discard')
  })
  await expect(page.locator('#draft-transition-dialog')).not.toBeVisible()
  await expect(dialog.locator('textarea')).toHaveValue('')
  await expect(dialog.locator('section')).toHaveCount(0)
  expect(await snapshot(page)).toBe(before)
  await dialog.locator('textarea').fill(codes.evf2.join('\n'))
  await dialog.getByRole('button', { name: '解析分享码', exact: true }).click()
  await expect(dialog.locator('h3')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
})

for (const completion of ['focus', 'native close'] as const) test('immediate unmount retires the queued dialog-' + completion + ' completion', async ({ page }) => {
  await start(page)
  const before = await snapshot(page)
  await page.evaluate(async pending => {
    const entry = await (await fetch('/src/main.ts')).text()
    const sveltePath = /from ["']([^"']+\/svelte\.js[^"']*)["']/.exec(entry)?.[1]
    if (!sveltePath) throw new Error('Application Svelte runtime not found')
    const { mount, unmount, flushSync, tick } = await import(/* @vite-ignore */ sveltePath)
    const componentPath = '/src/lib/ui/ShareDialog.svelte'
    const { default: ShareDialog } = await import(/* @vite-ignore */ componentPath)
    const target = document.createElement('div'); document.body.append(target)
    const component = mount(ShareDialog, { target, props: { open: true } })
    flushSync()
    // Mount effects have shown the dialog, but its tick continuation has not run.
    if (pending === 'native close') target.querySelector('dialog')!.close()
    await unmount(component)
    await tick()
    await new Promise<void>(resolve => setTimeout(resolve, 0))
  }, completion)
  await expect(page.locator('.share-dialog[open]')).toHaveCount(0)
  expect(await snapshot(page)).toBe(before)
})
