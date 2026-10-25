import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { catalogs, t } from '../../src/lib/i18n/keyed/messages'
import { languages, type Language } from '../../src/lib/i18n/languages'

async function prepare(page: Page) {
  await page.goto('/#library')
  await page.locator('.library-row').first().click()
  await page.route('https://images.evetech.net/**', route => route.abort())
  await page.evaluate(async () => {
    const infoPath = '/src/lib/item-info/state.svelte.ts', contractPath = '/src/lib/engine/host-contract.ts'
    const { itemInfo } = await import(/* @vite-ignore */ infoPath)
    const { HostClientError } = await import(/* @vite-ignore */ contractPath)
    const state = window as unknown as {
      requirementCalls: number; skillNameCalls: number; openRequirements: (mode: string, typeId?: number) => void
      releaseRequirements: () => void; releaseNames: () => void
    }
    state.requirementCalls = 0; state.skillNameCalls = 0
    state.openRequirements = (mode, id = 2889) => {
      const client = {
        source: 'engine',
        type: async (typeId: number) => {
          if (typeId !== id) {
            state.skillNameCalls++
            if (mode === 'name-delayed') await new Promise<void>(resolve => { state.releaseNames = resolve })
            if (mode === 'name-error') throw new HostClientError('ENGINE_TIMEOUT', 'private path token stderr')
          }
          return { status: 'available', value: { typeId,
            name: typeId === id ? 'Opaque item 2889' : 'Official skill',
            englishName: typeId === id ? 'Opaque item 2889' : 'Official skill', groupId: 1, path: [],
            names: typeId === id ? undefined : {
              en: 'Official skill', de: 'Offizieller Skill', fr: 'Compétence officielle',
              ja: '公式スキル', ru: 'Официальный навык', zh: '官方技能',
            },
            attributes: { 37: 0 }, attributeInfo: { 37: { displayName: { en: 'Retained attribute' } } },
          } }
        },
        requirements: mode === 'missing' ? undefined : async () => {
          state.requirementCalls++
          if (mode === 'delayed') await new Promise<void>(resolve => { state.releaseRequirements = resolve })
          if (mode === 'error') throw new HostClientError('ENGINE_TIMEOUT', 'private path token stderr')
          if (mode === 'unavailable') return { status: 'unavailable', reason: 'private path token stderr' }
          return { status: 'available', value: mode === 'empty' ? [] : [{ typeId: 3300, level: 5 }, { typeId: 3329, level: 0 }] }
        },
      }
      itemInfo.open(id, client as never, document.querySelector('#ship'))
    }
  })
}
async function open(page: Page, mode: string, typeId?: number) {
  await page.evaluate(({ mode, typeId }) => (window as unknown as {
    openRequirements: (mode: string, typeId?: number) => void
  }).openRequirements(mode, typeId), { mode, typeId })
  await expect(page.locator('#info-window h2')).toHaveText('Opaque item 2889')
}
async function counts(page: Page) {
  return page.evaluate(() => {
    const state = window as unknown as { requirementCalls: number; skillNameCalls: number }
    return { requirements: state.requirementCalls, names: state.skillNameCalls }
  })
}
async function noOverflow(root: Locator) {
  expect(await root.evaluate(root => {
    const bounds = root.getBoundingClientRect(), failures: string[] = []
    for (const element of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
      if (!(element instanceof HTMLElement) || !element.getBoundingClientRect().width || element.classList.contains('sr-only')) continue
      const rect = element.getBoundingClientRect()
      if (element.clientWidth > 0 && element.scrollWidth > element.clientWidth || rect.left < bounds.left || rect.right > bounds.right) {
        failures.push(element.className || element.tagName)
      }
      for (const node of element.childNodes) {
        if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) continue
        const range = document.createRange(); range.selectNodeContents(node)
        if ([...range.getClientRects()].some(text => text.left < rect.left || text.right > rect.right)) failures.push(node.textContent)
      }
    }
    return failures
  })).toEqual([])
}

for (const locale of Object.keys(languages) as Language[]) for (const theme of ['dark', 'light']) {
  test(`required skills ${locale}/${theme}: direct catalog states, localization and retained reads`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'New Item Info states only, not frozen references')
    await page.addInitScript(({ locale, theme }) => {
      localStorage.setItem('fitlab-language', locale); localStorage.setItem('fitlab.theme', theme)
    }, { locale, theme })
    await prepare(page)
    const window = page.locator('#info-window'), pane = window.locator('.info-requirements')
    const output = join(process.cwd(), 'test-results', 'host-catalog-localization')
    mkdirSync(output, { recursive: true })
    for (const mode of ['delayed', 'empty', 'missing', 'unavailable', 'error', 'name-error']) {
      const before = await counts(page)
      await open(page, mode)
      await expect(window.locator('[data-attribute-id="37"] td').nth(1)).toHaveText('0')
      // Metadata/default base tab never fetches requirements or skill names.
      expect(before).toEqual(await counts(page))
      await window.getByRole('button', { name: catalogs[locale]['itemInfo.tabRequirements'], exact: true }).click()
      if (mode === 'delayed') {
        await expect(pane).toHaveAttribute('aria-busy', 'true')
        await expect(pane).toContainText(catalogs[locale]['itemInfo.requirementsLoading'])
        await noOverflow(window)
        await page.evaluate(() => (window as unknown as { releaseRequirements: () => void }).releaseRequirements())
      }
      await expect(pane).toHaveAttribute('aria-busy', 'false')
      if (mode === 'delayed' || mode === 'name-error') {
        await expect(pane).toHaveAttribute('data-requirements-state', 'available')
        await expect(pane.locator('[data-skill-id="3300"]')).toHaveAttribute('data-required-level', '5')
        await expect(pane.locator('[data-skill-id="3329"]')).toHaveAttribute('data-required-level', '0')
        await expect(pane.locator('tbody tr')).toHaveCount(2)
        if (mode === 'name-error') await expect(pane).toContainText('ENGINE_TIMEOUT')
        else await expect(pane.locator('tbody tr').first()).toContainText(locale === 'de' ? 'Offizieller Skill'
          : locale === 'fr' ? 'Compétence officielle' : locale === 'ja' ? '公式スキル'
            : locale === 'ru' ? 'Официальный навык' : locale === 'zh-CN' ? '官方技能' : locale === 'zh-TW' ? '官方技能' : 'Official skill')
      } else {
        const key = mode === 'empty' ? 'itemInfo.requirementsEmpty'
          : mode === 'error' ? 'itemInfo.diagnosticEngineTimeout' : 'itemInfo.requirementsUnavailable'
        await expect(pane.locator('[role="status"]')).toHaveText(key === 'itemInfo.diagnosticEngineTimeout'
          ? t(locale, key, { code: 'ENGINE_TIMEOUT' }) : catalogs[locale][key])
        await expect(pane.locator('tbody tr')).toHaveCount(0)
        await expect(pane).toHaveAttribute('data-requirements-state', mode === 'empty' ? 'available' : mode === 'error' ? 'error' : 'unavailable')
      }
      await expect(pane).not.toContainText(/private|path|token|stderr/)
      await noOverflow(window)
      const path = join(output, `item-requirements-${locale}-${theme}-${mode}.png`)
      await page.screenshot({ path }); await info.attach(`requirements-${mode}`, { path, contentType: 'image/png' })
      const retained = await counts(page)
      await window.getByRole('button', { name: catalogs[locale]['itemInfo.tabBase'], exact: true }).click()
      await expect(window.locator('[data-attribute-id="37"] td').nth(1)).toHaveText('0')
      await window.getByRole('button', { name: catalogs[locale]['itemInfo.tabRequirements'], exact: true }).click()
      const alternate = locale === 'en' ? 'fr' : 'en'
      await page.evaluate(async locale => {
        const path = '/src/lib/settings/language.svelte.ts'
        const { language } = await import(/* @vite-ignore */ path); language.set(locale)
      }, alternate)
      await expect(window.getByRole('button', { name: catalogs[alternate]['itemInfo.tabRequirements'], exact: true })).toHaveAttribute('aria-pressed', 'true')
      expect(await counts(page)).toEqual(retained)
      expect(retained.requirements - before.requirements).toBe(mode === 'missing' ? 0 : 1)
      expect(retained.names - before.names).toBe(mode === 'delayed' || mode === 'name-error' ? 2 : 0)
      await page.evaluate(async locale => {
        const path = '/src/lib/settings/language.svelte.ts'
        const { language } = await import(/* @vite-ignore */ path); language.set(locale)
      }, locale)
      await page.keyboard.press('Escape')
      await expect(page.locator('#ship')).toBeFocused()
    }
  })
}

test('required skills ignore late replies after close or replacement, and retain an in-flight read across tabs', async ({ page }) => {
  await prepare(page)
  const window = page.locator('#info-window'), pane = window.locator('.info-requirements')
  await open(page, 'delayed')
  await window.getByRole('button', { name: catalogs['zh-CN']['itemInfo.tabRequirements'], exact: true }).click()
  await expect(pane).toHaveAttribute('data-requirements-state', 'loading')
  await window.getByRole('button', { name: catalogs['zh-CN']['itemInfo.tabBase'], exact: true }).click()
  await page.evaluate(() => (window as unknown as { releaseRequirements: () => void }).releaseRequirements())
  await window.getByRole('button', { name: catalogs['zh-CN']['itemInfo.tabRequirements'], exact: true }).click()
  await expect(pane.locator('tbody tr')).toHaveCount(2)
  expect(await counts(page)).toEqual({ requirements: 1, names: 2 })
  await open(page, 'delayed')
  await window.getByRole('button', { name: catalogs['zh-CN']['itemInfo.tabRequirements'], exact: true }).click()
  await expect(pane).toHaveAttribute('data-requirements-state', 'loading')
  await open(page, 'empty', 2890)
  await window.getByRole('button', { name: catalogs['zh-CN']['itemInfo.tabRequirements'], exact: true }).click()
  await expect(pane).toContainText(catalogs['zh-CN']['itemInfo.requirementsEmpty'])
  await page.evaluate(() => (window as unknown as { releaseRequirements: () => void }).releaseRequirements())
  await expect.poll(() => counts(page)).toEqual({ requirements: 3, names: 4 })
  await expect(pane).toContainText(catalogs['zh-CN']['itemInfo.requirementsEmpty'])
  await expect(pane.locator('tbody tr')).toHaveCount(0)
  await open(page, 'name-delayed')
  await window.getByRole('button', { name: catalogs['zh-CN']['itemInfo.tabRequirements'], exact: true }).click()
  await expect.poll(() => counts(page)).toEqual({ requirements: 4, names: 5 })
  await page.keyboard.press('Escape')
  // The sequential second name lookup is released separately, without opening another window.
  await page.evaluate(() => (window as unknown as { releaseNames: () => void }).releaseNames())
  await expect.poll(() => counts(page)).toEqual({ requirements: 4, names: 6 })
  await page.evaluate(() => (window as unknown as { releaseNames: () => void }).releaseNames())
  await expect(window).toHaveCount(0)
})
