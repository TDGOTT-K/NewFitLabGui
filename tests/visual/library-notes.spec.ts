import { expect, test, type Page } from '@playwright/test'
import fixture from '../../reference/fixture.json' with { type: 'json' }

// Deterministic GUI-only records derived from the public fixture; no live engine,
// old app storage, or real personal saves. Full notes must never be truncated data.
const source = fixture.fits[0]!
const firstId = 'personal-12345678-1234-1234-1234-123456789abc'
const multiline = [source.notes, ...Array.from({ length: 12 }, (_, i) => `Synthetic line ${i + 2}`), 'end-only needle'].join('\n')
const wrapped = `${source.notes} ${'UnbrokenSyntheticNote'.repeat(32)} end-only needle`

async function setup(page: Page, notes: string) {
  await page.addInitScript(({ firstId, source, notes }) => {
    const fits = Array.from({ length: 20 }, (_, i) => ({
      id: i === 0 ? firstId : `personal-12345678-1234-1234-1234-${String(i).padStart(12, '0')}`,
      name: `${source.name} ${i + 1}`, notes, tags: [...source.tags], characterName: source.characterName,
      request: { schemaVersion: 'fit-eval-v1', hullTypeId: source.shipId, modules: [], drones: [], cargo: null,
        implants: [], boosters: [], skills: { defaultLevel: 0, levels: {} } },
    }))
    let selectedId: string | null = null
    const harness = window as unknown as { fitlabPersonalFits: unknown; notesWrites: number; notesSelections: number }
    harness.notesWrites = 0; harness.notesSelections = 0
    harness.fitlabPersonalFits = {
      list: async () => ({ ok: true, library: { version: 1, fits: structuredClone(fits), selectedId } }),
      select: async (id: string) => {
        harness.notesSelections++; selectedId = id
        return { ok: true, library: { version: 1, fits: structuredClone(fits), selectedId } }
      },
      save: async () => { harness.notesWrites++; return { ok: false, code: 'UNEXPECTED_WRITE' } },
      delete: async () => { harness.notesWrites++; return { ok: false, code: 'UNEXPECTED_WRITE' } },
    }
  }, { firstId, source, notes })
  await page.goto('/#library')
  await expect(page.locator(`[data-fit-id="${firstId}"]`)).toBeVisible()
}

async function state(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts', { workbench } = await import(/* @vite-ignore */ path)
    const harness = window as unknown as { notesWrites: number; notesSelections: number }
    return JSON.stringify({ snapshot: workbench.snapshot(), past: workbench.past, future: workbench.future,
      revision: workbench.revision, dirty: workbench.dirty, local: { ...localStorage }, session: { ...sessionStorage },
      writes: harness.notesWrites, selections: harness.notesSelections })
  })
}

for (const theme of ['dark', 'light'] as const) for (const [kind, notes] of [['multiline', multiline], ['wrapped', wrapped]] as const) {
  test(`Library notes ${theme}/${kind}: three-line preview sends wheel to list and retains full content`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'new', 'New GUI behavior; frozen references are not regenerated')
    await setup(page, notes)
    if (theme === 'light') await page.getByRole('button', { name: '☼ 日间', exact: true }).click()
    const row = page.locator(`[data-fit-id="${firstId}"]`), preview = row.locator('.library-fit-notes')
    const list = page.locator('#library-list')
    await expect(preview).toHaveText(notes)
    await expect(preview).toHaveAttribute('title', notes)
    await expect(preview, 'old style.css:317 is a clamped preview, not a nested scrollbar').toHaveCSS('-webkit-line-clamp', '3')
    await expect(preview).toHaveCSS('-webkit-box-orient', 'vertical')
    await expect(preview).toHaveCSS('overflow-x', 'hidden')
    await expect(preview).toHaveCSS('overflow-y', 'hidden')
    const height = await preview.evaluate(el => ({ height: el.getBoundingClientRect().height, line: parseFloat(getComputedStyle(el).lineHeight) }))
    expect(Math.round(height.height)).toBe(Math.round(height.line * 3))
    const before = await state(page)
    await preview.hover(); await page.mouse.wheel(0, 120)
    await expect.poll(() => list.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
    expect(await preview.evaluate(el => el.scrollTop)).toBe(0)
    expect(await state(page)).toBe(before)
    await list.evaluate(el => { el.scrollTop = 0 })
    await row.press('Shift+F10'); await expect(page.locator('.library-row-menu')).toBeVisible()
    await page.keyboard.press('Escape'); await expect(row).toBeFocused()
    expect(await state(page)).toBe(before)
    // Hidden preview lines still participate in the existing full-note search.
    await page.locator('#library-search').fill('end-only needle')
    await expect(page.locator('.library-row')).toHaveCount(20)
    await expect(row).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath(`library-notes-${theme}-${kind}.png`) })
    await row.press('Enter')
    await expect(page).toHaveURL(/#fitting$/)
    await expect(page.locator('#fit-notes-text')).toHaveText(notes)
    expect(await page.evaluate(() => (window as unknown as { notesWrites: number }).notesWrites)).toBe(0)
  })
}

test('Library notes: narrow layout clamps wrapped notes, empty fixture keeps placeholder and row navigation', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'new', 'New GUI regression only')
  await setup(page, wrapped)
  await page.setViewportSize({ width: 760, height: 900 })
  const row = page.locator(`[data-fit-id="${firstId}"]`), notes = row.locator('.library-fit-notes')
  await expect(notes).toHaveCSS('grid-row-start', '2')
  await expect(notes).toHaveCSS('-webkit-line-clamp', '3')
  const bounds = await notes.boundingBox(), rowBounds = await row.boundingBox()
  expect(bounds!.x).toBeGreaterThanOrEqual(rowBounds!.x)
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(rowBounds!.x + rowBounds!.width)
  const before = await state(page)
  await page.locator('#library-search').fill('end-only needle'); await row.focus(); await row.press('ArrowDown')
  await expect(page.locator('.library-row').nth(1)).toBeFocused()
  expect(await state(page)).toBe(before)
  // Empty note treatment is a display state, not a stored "no notes" string.
  await page.evaluate(async () => {
    const path = '/src/lib/library/personal.svelte.ts', { personalLibrary } = await import(/* @vite-ignore */ path)
    personalLibrary.fits = personalLibrary.fits.map((fit: { notes: string }) => ({ ...fit, notes: '' }))
  })
  await page.locator('#library-search').fill('')
  await expect(notes).toHaveClass(/is-empty/)
  await expect(notes).toHaveText('暂无备注')
  await expect(notes).toHaveAttribute('title', '暂无备注')
  await expect(notes).toHaveCSS('opacity', '0.5')
  expect(await state(page)).toBe(before)
})
