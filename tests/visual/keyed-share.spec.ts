import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { catalogs, t } from '../../src/lib/i18n/keyed/messages'
import { languages, type Language } from '../../src/lib/i18n/languages'
import codes from '../../src/lib/share/fixtures.json' with { type: 'json' }
import fixture from '../../reference/fixture.json' with { type: 'json' }
import { decodeFitCodes, exportV2 } from '../../src/lib/share/codec'
import { emptyFitting } from '../../src/lib/workbench/fitting'

async function localeInOpenDialog(page: Page, locale: Language) {
  // A retained error must react to the preference without reopening or reparsing.
  await page.evaluate(async selected => {
    const path = '/src/lib/settings/language.svelte.ts'
    const { language } = await import(/* @vite-ignore */ path)
    language.set(selected)
  }, locale)
  await expect(page.locator('html')).toHaveAttribute('lang', locale)
}

async function review(page: Page, dialog: Locator, info: TestInfo, name: string) {
  const overflow = await dialog.evaluate(root => {
    const bounds = root.getBoundingClientRect()
    return [root, ...root.querySelectorAll<HTMLElement>('b, p, h3, textarea, button, section')]
      .filter(element => element.getBoundingClientRect().width > 0)
      .filter(element => element.scrollWidth > element.clientWidth ||
        element.getBoundingClientRect().right > bounds.right || element.getBoundingClientRect().left < bounds.left)
      .map(element => element.getAttribute('aria-label') || element.textContent?.slice(0, 80) || element.tagName)
  })
  expect(overflow, 'share labelled controls and text must not overflow or clip').toEqual([])
  await dialog.evaluate(root => { root.scrollTop = 0 })
  const screenshot = info.outputPath(`share-${name}.png`)
  await page.screenshot({ path: screenshot })
  await info.attach(`share-${name}`, { path: screenshot, contentType: 'image/png' })
  const scrolled = await dialog.evaluate(root => {
    if (root.scrollHeight <= root.clientHeight) return false
    root.scrollTop = root.scrollHeight
    return true
  })
  if (scrolled) {
    const bottom = info.outputPath(`share-${name}-bottom.png`)
    await page.screenshot({ path: bottom })
    await info.attach(`share-${name}-bottom`, { path: bottom, contentType: 'image/png' })
  }
}

for (const locale of Object.keys(languages) as Language[]) {
  for (const theme of ['dark', 'light'] as const) {
    test(`keyed share ${locale}/${theme}: preview, retained diagnostics, import and export`, async ({ page }, info) => {
      test.skip(info.project.name !== 'new', 'Review screenshots are not frozen references')
      await page.addInitScript(({ locale, theme }) => {
        localStorage.setItem('fitlab-language', locale)
        localStorage.setItem('fitlab.theme', theme)
      }, { locale, theme })
      await page.goto('/#library')
      const catalog = catalogs[locale]
      const tag = `${locale}-${theme}`
      await page.locator('#import-fit-image').click()
      const dialog = page.locator('.share-dialog[open]')
      const input = dialog.locator('textarea')
      const status = dialog.getByRole('status')
      const parse = dialog.getByRole('button', { name: catalog['share.parse'], exact: true })
      await expect(dialog).toHaveAttribute('aria-label', catalog['share.importTitle'])
      await expect(dialog.locator('.heading b')).toHaveText(catalog['share.importTitle'])
      await expect(dialog.locator('p').nth(0)).toHaveText(catalog['share.importNote'])
      await expect(dialog.locator('p').nth(1)).toHaveText(catalog['share.importSafety'])
      await expect(input).toHaveAttribute('aria-label', catalog['share.codeLabel'])
      await expect(input).toBeFocused()
      await expect(status).toHaveText(catalog['share.ephemeral'])
      await expect(parse).toBeDisabled()

      await input.fill('EVF4:broken')
      await expect(status).toHaveText(catalog['share.changed'])
      await parse.click()
      await expect(status).toHaveText(catalog['share.errorStructure'])
      await review(page, dialog, info, `invalid-${tag}`)
      // No operation changes the retained descriptor; switching locale renders it again.
      await localeInOpenDialog(page, locale === 'en' ? 'ru' : 'en')
      await expect(status).toHaveText(catalogs[locale === 'en' ? 'ru' : 'en']['share.errorStructure'])
      await localeInOpenDialog(page, locale)
      await expect(status).toHaveText(catalog['share.errorStructure'])

      await input.fill(codes.extended3.slice(1).join('\n'))
      await parse.click()
      await expect(status).toHaveText(catalog['share.errorIncomplete'])
      await input.fill(codes.extended3.join('\n'))
      await parse.click()
      await expect(status).toHaveText(t(locale, 'share.parsedUnsupported', { format: 'EVF3' }))
      await review(page, dialog, info, `extended-${tag}`)

      await input.fill(codes.empty4.join('\n'))
      await parse.click()
      await expect(status).toHaveText(t(locale, 'share.parsedFingerprint', { format: 'EVF4' }))
      await expect(dialog.locator('[data-share-counts]')).toHaveText(t(locale, 'share.previewMissingCargo', { hull: 587, modules: 0, drones: 0 }))
      await review(page, dialog, info, `fingerprint-${tag}`)

      await input.fill(codes.evf2.join('\n'))
      await parse.click()
      await expect(status).toHaveText(t(locale, 'share.parsedValid', { format: 'EVF2' }))
      await expect(dialog.locator('h3')).toHaveText(fixture.fits[0]!.name)
      await expect(dialog.locator('section p').last()).toHaveText(fixture.fits[0]!.notes)
      await expect(dialog.locator('[data-share-counts]')).toHaveText(t(locale, 'share.preview', { hull: 587, modules: 1, drones: 1, cargo: 2 }))
      await review(page, dialog, info, `preview-${tag}`)
      const before = await page.evaluate(() => ({ ...localStorage }))
      await dialog.getByRole('button', { name: catalog['share.apply'], exact: true }).click()
      await expect(page).toHaveURL(/#fitting$/)
      await expect(page.locator('#message')).toHaveText(t(locale, 'share.imported', { format: 'EVF2' }))
      const fighters = page.locator('#bay-config > #fighter-config')
      await expect(fighters).toHaveCount(0)
      expect(await page.evaluate(() => ({ ...localStorage }))).toEqual(before)
      await page.locator('#export-fit').click()
      await expect(dialog).toHaveAttribute('aria-label', catalog['share.exportTitle'])
      await expect(dialog.locator('p').first()).toHaveText(catalog['share.exportNote'])
      await expect(status).toHaveText(catalog['share.exportGenerated'])
      await expect(input).toHaveValue(codes.evf2.join('\n'))
      await expect(input).toHaveAttribute('readonly', '')
      await review(page, dialog, info, `export-${tag}`)
      await page.keyboard.press('Escape')
      await expect(page.locator('#export-fit')).toBeFocused()

      await page.locator('#fit-library').click()
      await page.locator('#import-fit-image').click()
      await input.fill(codes.extended3.join('\n')); await parse.click()
      await dialog.getByRole('button', { name: catalog['share.apply'], exact: true }).click()
      await page.locator('#draft-transition-dialog [data-draft-choice="discard"]').click()
      await expect(page.locator('.inspector .notice')).toHaveText(catalog['share.limitUnsupported'])
      await expect(fighters.locator('.slot-heading')).toHaveText(catalog['slots.fighters'])
      await expect(fighters.getByRole('status')).toHaveText(catalog['slots.fighterCatalogUnavailable'])
      await expect(fighters.locator('button, input, .fighter-row, [draggable="true"]')).toHaveCount(0)
      await fighters.scrollIntoViewIfNeeded()
      expect(await fighters.evaluate(node => node === node.parentElement?.firstElementChild &&
        node.scrollWidth <= node.clientWidth)).toBe(true)
      await info.attach(`fighter-unavailable-${tag}`, { body: await fighters.screenshot(), contentType: 'image/png' })
      await page.locator('#export-fit').click()
      await expect(status).toHaveText(catalog['share.errorExportLoss'])
      await expect(input).toHaveValue('')
      await review(page, dialog, info, `refused-${tag}`)
      await localeInOpenDialog(page, locale === 'en' ? 'ru' : 'en')
      await expect(status).toHaveText(catalogs[locale === 'en' ? 'ru' : 'en']['share.errorExportLoss'])
      await page.keyboard.press('Escape')
      const switched = catalogs[locale === 'en' ? 'ru' : 'en']
      await expect(page.locator('.inspector .notice')).toHaveText(switched['share.limitUnsupported'])
      await expect(fighters.locator('.slot-heading')).toHaveText(switched['slots.fighters'])
      await expect(fighters.getByRole('status')).toHaveText(switched['slots.fighterCatalogUnavailable'])
      await expect(page.locator('#message')).toHaveText(t(locale === 'en' ? 'ru' : 'en', 'share.imported', { format: 'EVF3' }))
    })
  }
}

test('share user-authored names, notes, tags and pilots are opaque across locale changes', async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'GUI interaction only')
  const name = '<script>保存 {count} $&</script>'
  const notes = '<img src=x onerror=alert(1)> Настройки 設定 {format}'
  const tags = ['设置', '<script>{count}</script>']
  const pilot = '设置 <script>{format}</script>'
  const portable = await exportV2({ ...fixture.fits[0]!, name, notes, tags }, emptyFitting(587), pilot)
  await page.goto('/#library')
  await page.locator('#import-fit-image').click()
  const dialog = page.locator('.share-dialog[open]')
  await dialog.locator('textarea').fill(portable.join('\n'))
  await dialog.getByRole('button', { name: '解析分享码', exact: true }).click()
  await expect(dialog.locator('h3')).toHaveText(name)
  await expect(dialog.locator('section p').last()).toHaveText(notes)
  await expect(dialog.locator('section script, section img')).toHaveCount(0)
  for (const locale of Object.keys(languages) as Language[]) {
    await localeInOpenDialog(page, locale)
    await expect(dialog.locator('h3')).toHaveText(name)
    await expect(dialog.locator('section p').last()).toHaveText(notes)
    await expect(dialog.getByRole('status')).toHaveText(t(locale, 'share.parsedValid', { format: 'EVF2' }))
    await expect(dialog.locator('textarea')).toHaveValue(portable.join('\n'))
  }
  await dialog.getByRole('button', { name: catalogs.fr['share.apply'], exact: true }).click()
  const snapshot = await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    return JSON.parse(JSON.stringify(workbench.fitting.share))
  })
  expect(snapshot).toMatchObject({ name, notes, tags, pilot })
  await page.locator('#export-fit').click()
  await expect(dialog.locator('textarea')).toHaveValue(portable.join('\n'))
})

test('legacy EVF3 fallback and explicit plan names do not change with the UI preference', async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'GUI preference regression only')
  const base = await decodeFitCodes(await exportV2(fixture.fits[0]!, emptyFitting(587), fixture.fits[0]!.characterName))
  const implants = [{ typeId: 19540, slot: 1 }]
  const cases = [
    { implantPlan: implants },
    { loadoutPlan: { implants, boosters: [] } },
    { loadoutPlan: { name: '', implants, boosters: [] } },
    { loadoutPlan: { name: '用户 <script> {name} $&', implants, boosters: [] } },
  ].map(extra => ({ slots: [], drones: [], cargo: [], cargoDeclared: true, ...extra }))
  await page.goto('/#library')
  for (const extra of cases) {
    let expected: string | undefined
    for (const locale of Object.keys(languages) as Language[]) {
      const snapshot = await page.evaluate(async ({ locale, base, extra }) => {
        const preference = '/src/lib/settings/language.svelte.ts'
        const payload = '/src/lib/share/payload.ts'
        const codec = '/src/lib/share/codec.ts'
        const { language } = await import(/* @vite-ignore */ preference)
        const { applyV3 } = await import(/* @vite-ignore */ payload)
        const { fittingFromShare } = await import(/* @vite-ignore */ codec)
        language.set(locale)
        const portable = applyV3({ ...structuredClone(base), format: 'EVF3' }, extra)
        return JSON.stringify({ portable, projected: fittingFromShare(portable) })
      }, { locale, base, extra })
      const parsed = JSON.parse(snapshot)
      expect(parsed.portable.plan).toEqual({ name: extra.loadoutPlan?.name || '分享方案', implants, boosters: [] })
      expected ??= snapshot
      expect(snapshot).toBe(expected)
    }
  }
})
