import { expect, test, type Page } from '@playwright/test'
import type { FitInput } from '../../src/lib/engine/types'

// Synthetic lifecycle controls, not live engine results. Real fixed-Host success
// and native main/preload/persistence are exercised by the integration test.
async function prepare(page: Page, theme: string) {
  await page.addInitScript(theme => localStorage.setItem('fitlab.theme', theme), theme)
  await page.goto('/#library')
  await page.locator('.library-row').click()
  await page.route('https://images.evetech.net/**', route => route.abort())
  await page.evaluate(async () => {
    const infoPath = '/src/lib/item-info/state.svelte.ts', storePath = '/src/lib/workbench/store.svelte.ts'
    const { itemInfo } = await import(/* @vite-ignore */ infoPath)
    const { workbench } = await import(/* @vite-ignore */ storePath)
    const state = window as unknown as { openInfo: (delayed?: boolean) => void; releaseInfo: () => void }
    state.openInfo = delayed => itemInfo.open(587, {
      source: 'engine',
      type: async (typeId: number) => ({ status: 'available', value: {
        typeId, name: typeId === 587 ? 'Synthetic Rifter' : 'Synthetic direct skill',
        englishName: 'Synthetic identity', groupId: 1, path: [],
      } }),
      requirements: async () => {
        if (delayed) await new Promise<void>(resolve => { state.releaseInfo = resolve })
        return { status: 'available', value: [{ typeId: 3329, level: 1 }] }
      },
    } as never, document.querySelector('#ship'), true)
    // Establish one undoable metadata edit through the real store, not direct
    // field replacement. Computation remains the explicit unavailable DEV client.
    workbench.edit({ ...workbench.fit, name: 'Initial lifecycle edit' }, { key: 'workbenchTitle.nameChanged', params: {} })
  })
}
async function open(page: Page, delayed = false) {
  await page.evaluate(delayed => (window as unknown as { openInfo: (delayed: boolean) => void }).openInfo(delayed), delayed)
  await expect(page.locator('#info-window h2')).toHaveText('Synthetic Rifter')
  await page.locator('#info-window').getByRole('button', { name: '所需技能', exact: true }).click()
  await expect(page.locator('.info-requirements')).toHaveAttribute('data-requirements-state', delayed ? 'loading' : 'available')
}
const snapshot = (page: Page) => page.evaluate(async () => {
  const path = '/src/lib/workbench/store.svelte.ts'
  const { workbench } = await import(/* @vite-ignore */ path)
  return JSON.stringify({ input: workbench.input, fit: workbench.fit, past: workbench.past, future: workbench.future,
    revision: workbench.revision, dirty: workbench.dirty, storage: { ...localStorage } })
})

for (const theme of ['dark', 'light']) {
  test(`Item Info closes for committed edits, undo and redo only (${theme})`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Current lifecycle, not reference capture')
    await prepare(page, theme)
    for (const action of ['edit', 'undo', 'redo']) {
      await open(page)
      await expect(page.locator('[data-skill-id="3329"] b')).toHaveText('I')
      if (action === 'edit') await page.evaluate(async () => {
        const path = '/src/lib/workbench/store.svelte.ts'
        const { workbench } = await import(/* @vite-ignore */ path)
        workbench.edit({ ...workbench.fit, notes: 'Committed new notes' }, { key: 'workbenchTitle.notesChanged', params: {} })
      })
      else await page.locator(`#${action}`).click()
      await expect(page.locator('#info-window')).toHaveCount(0)
      await expect(page.locator('#ship')).toBeFocused()
      const after = await snapshot(page)
      // Dismissal itself creates neither another edit nor a delayed write.
      await page.waitForTimeout(250)
      expect(await snapshot(page)).toBe(after)
    }
  })

  test(`Item Info stays open on view-only and no-op/cancelled actions (${theme})`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Current lifecycle only')
    await prepare(page, theme); await open(page)
    const before = await snapshot(page)
    await page.locator('#search').fill('200mm')
    await page.locator('#ship').click({ button: 'right' })
    await page.keyboard.press('Escape')
    await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts'
      const { workbench } = await import(/* @vite-ignore */ path)
      workbench.edit({ ...workbench.fit }, { key: 'workbenchTitle.nameChanged', params: {} })
    })
    await expect(page.locator('#info-window')).toBeVisible()
    expect(await snapshot(page)).toBe(before)
    // Explicit dismissal must retain its existing focus/zero-edit contract.
    await page.keyboard.press('Escape')
    await expect(page.locator('#info-window')).toHaveCount(0)
    await expect(page.locator('#ship')).toBeFocused()
    expect(await snapshot(page)).toBe(before)
  })

  test(`late requirements cannot revive an invalidated window or overwrite a replacement (${theme})`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Current lifecycle only')
    await prepare(page, theme); await open(page, true)
    await page.locator('#undo').click()
    await expect(page.locator('#info-window')).toHaveCount(0)
    await open(page)
    const before = await snapshot(page)
    await page.evaluate(() => (window as unknown as { releaseInfo: () => void }).releaseInfo())
    await expect(page.locator('.info-requirements')).toHaveAttribute('data-requirements-state', 'available')
    await expect(page.locator('[data-skill-id="3329"] b')).toHaveText('I')
    expect(await snapshot(page)).toBe(before)
    await page.keyboard.press('Escape')
    await expect(page.locator('#info-window')).toHaveCount(0)
  })

  test(`result arrival in an already open input lifetime does not dismiss Item Info (${theme})`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Current lifecycle only')
    await prepare(page, theme)
    await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts'
      const { workbench } = await import(/* @vite-ignore */ path)
      const state = window as unknown as { finishCalculation: () => void }
      const evaluate = workbench.engineClient.evaluateFit.bind(workbench.engineClient)
      workbench.engineClient = { evaluateFit: async (input: FitInput) => {
        await new Promise<void>(resolve => { state.finishCalculation = resolve })
        return evaluate(input)
      } }
    })
    await open(page)
    await page.evaluate(() => (window as unknown as { finishCalculation: () => void }).finishCalculation())
    await expect(page.locator('#info-window')).toBeVisible()
    await expect(page.locator('[data-skill-id="3329"] b')).toHaveText('I')
  })
}
