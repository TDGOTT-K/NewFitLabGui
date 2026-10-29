import { expect, test, type Page } from '@playwright/test'
import { resolve, sep } from 'node:path'
import { CHARACTER_KEY } from '../../src/lib/characters/model'
import { t } from '../../src/lib/i18n/keyed/messages'
import { languages, type Language } from '../../src/lib/i18n/languages'
import type { SkillPointRequest } from '../../src/lib/engine/catalog-contract'

type PointControls = { calls: SkillPointRequest[]; reject(indices: number[]): void }
const errors = new WeakMap<Page, string[]>()
async function setup(page: Page, theme: 'dark' | 'light', capability = true) {
  errors.set(page, [])
  page.on('pageerror', error => errors.get(page)!.push(error.message))
  await page.addInitScript(({ key, theme, capability }) => {
    localStorage.setItem('fitlab-language', 'en')
    localStorage.setItem('fitlab.theme', theme)
    localStorage.setItem(key, JSON.stringify({ folders: [], characters: [
      { id: 'sp-alpha', name: 'Synthetic Alpha', folder: '', profile: { defaultLevel: 5, levels: { 3300: 3, 3302: 0 } } },
      { id: 'sp-beta', name: 'Synthetic Beta', folder: '', profile: { defaultLevel: 0, levels: { 3300: 0, 3302: 2 } } },
    ] }))
    // Synthetic navigation identities and NEGATIVE transport controls only.
    // No successful SP payload, Host capability acceptance or engine calculation.
    const calls: SkillPointRequest[] = [], rejects: ((error: Error) => void)[] = []
    const controls: PointControls = { calls, reject: indices => {
      for (const index of indices) rejects[index]!(new Error('opaque private transport diagnostic'))
    } }
    Object.assign(window, { pointControls: controls })
    const types = [3300, 3302].map((typeId, index) => ({ typeId, groupId: 255 + index, categoryId: 16,
      published: true, name: `Synthetic skill ${typeId}` }))
    const success = (result: unknown) => Promise.resolve({ ok: true as const, result })
    Object.assign(window, { fitlabEngine: {
      engineInfo: () => success({ schemaVersion: 'fit-eval-v1', engineVersion: 'synthetic', dataBuild: 3503375,
        dataSourceSha256: 'synthetic', unsupported: [], categories: [{ categoryId: 16,
          groups: types.map(type => ({ groupId: type.groupId, name: `Synthetic group ${type.groupId}`, published: true })) }] }),
      searchCatalog: (params: { categoryId?: number; offset?: number }) => success({ total: params.categoryId === 16 ? types.length : 0,
        offset: params.offset ?? 0, types: params.categoryId === 16 ? types : [] }),
      catalogType: () => { throw new Error('Unexpected catalog detail in negative SP control') },
      catalogCharges: () => success({ total: 0, offset: 0, types: [] }),
      evaluateFit: () => success({ schemaVersion: 'fit-eval-v1', engineVersion: 'synthetic', dataBuild: 3503375,
        items: {}, stats: {}, issues: [], unsupported: ['cap.stability', 'damage.applied', 'fighters'] }),
      ...(capability ? { projectSkillPoints: (params: SkillPointRequest) => {
        calls.push(structuredClone(params))
        return new Promise((_resolve, reject) => { rejects.push(reject) })
      } } : {}),
    } })
  }, { key: CHARACTER_KEY, theme, capability })
  const root = resolve('dist')
  await page.route('https://images.evetech.net/**', route => route.abort())
  await page.route('http://character-points.localhost/**', async route => {
    const pathname = new URL(route.request().url()).pathname
    const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname))
    if (!file.startsWith(root + sep)) return route.abort()
    await route.fulfill({ path: file })
  })
  await page.goto('http://character-points.localhost/#characters')
  await page.locator('[data-id="sp-alpha"]').click()
  await page.locator('#skills-learned').uncheck()
  await expect(page.locator('.character-skill-group')).toHaveCount(2)
}
const calls = (page: Page) => page.evaluate(() => (window as unknown as { pointControls: PointControls }).pointControls.calls)
const reject = (page: Page, indices: number[]) => page.evaluate(indices =>
  (window as unknown as { pointControls: PointControls }).pointControls.reject(indices), indices)
const hint = (locale: Language, key: 'characters.pointsPending' | 'characters.pointsUnavailable' | 'characters.pointsFailed', minimum = true) =>
  t(locale, 'characters.pointsStateHint', { semantics: t(locale, minimum ? 'catalog.minimumPointsNote' : 'characters.pointsHint'), state: t(locale, key) })
const group = (page: Page, id: number) => page.locator(`[data-skill-group="${id}"] > summary`)

test.afterEach(async ({ page }) => { expect(errors.get(page) ?? []).toEqual([]) })

for (const theme of ['dark', 'light'] as const) {
  test(`SP negative request explanations retain exact profiles and reject stale responses (${theme})`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Production renderer negative controls only')
    await setup(page, theme)
    const saved = await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
    const total = page.locator('#character-skill-points')
    const alpha = [{ typeId: 3300, level: 3 }, { typeId: 3302, level: 0 }]
    await expect.poll(async () => (await calls(page)).slice(-3).map(call => call.skills)).toEqual([alpha, [alpha[0]], [alpha[1]]])
    const alphaCount = (await calls(page)).length
    const alphaIndices = [alphaCount - 3, alphaCount - 2, alphaCount - 1]
    await expect(total.locator('> span')).toHaveText(t('en', 'catalog.minimumSkillPoints'))
    await expect(total.locator('strong')).toHaveText('—')
    await expect(total).toHaveAttribute('title', hint('en', 'characters.pointsPending'))
    await expect(total).toHaveAttribute('aria-busy', 'true')
    await expect(total).toHaveAttribute('role', 'status')
    await expect(total).toHaveAccessibleDescription(hint('en', 'characters.pointsPending'))
    for (const id of [255, 256]) {
      await expect(group(page, id)).toHaveAttribute('title', hint('en', 'characters.pointsPending'))
      await expect(group(page, id).locator('.group-skill-sp')).toHaveText(t('en', 'characters.groupPoints', { points: '—' }))
      await expect(group(page, id)).toHaveAccessibleDescription(hint('en', 'characters.pointsPending'))
    }

    await reject(page, [alphaIndices[1]!])
    await expect(group(page, 255)).toHaveAttribute('title', hint('en', 'characters.pointsFailed'))
    await expect(group(page, 255)).toHaveAttribute('aria-busy', 'false')
    await expect(group(page, 256)).toHaveAttribute('aria-busy', 'true')
    await expect(total).toHaveAttribute('title', hint('en', 'characters.pointsPending'))

    // Locale changes re-render retained pending/error descriptors without new RPCs.
    await page.getByRole('link', { name: t('en', 'header.settings'), exact: true }).click()
    for (const locale of Object.keys(languages) as Language[]) {
      await page.locator('#settings-language').selectOption(locale)
      await expect(total).toHaveAttribute('title', hint(locale, 'characters.pointsPending'))
      await expect(total).toHaveAccessibleDescription(hint(locale, 'characters.pointsPending'))
      await expect(group(page, 255)).toHaveAttribute('title', hint(locale, 'characters.pointsFailed'))
      await expect(group(page, 255)).toHaveAccessibleDescription(hint(locale, 'characters.pointsFailed'))
    }
    await page.locator('#settings-language').selectOption('en')
    await page.keyboard.press('Escape')
    expect((await calls(page)).length).toBe(alphaCount)

    await page.locator('[data-id="sp-beta"]').click()
    await page.locator('#skills-learned').uncheck()
    const beta = [{ typeId: 3300, level: 0 }, { typeId: 3302, level: 2 }]
    await expect.poll(async () => (await calls(page)).slice(-3).map(call => call.skills)).toEqual([beta, [beta[0]], [beta[1]]])
    const betaCount = (await calls(page)).length
    await expect(group(page, 255)).toHaveAttribute('title', hint('en', 'characters.pointsPending'))
    // These are actual old-profile rejections, not predicted cancellation success.
    await reject(page, [alphaIndices[0]!, alphaIndices[2]!])
    await expect(total).toHaveAttribute('title', hint('en', 'characters.pointsPending'))
    await expect(group(page, 256)).toHaveAttribute('title', hint('en', 'characters.pointsPending'))
    await reject(page, [betaCount - 3])
    await expect(total).toHaveAttribute('title', hint('en', 'characters.pointsFailed'))
    await expect(total).toHaveAttribute('aria-busy', 'false')
    await expect(total).toHaveAccessibleDescription(hint('en', 'characters.pointsFailed'))
    await expect(total.locator('strong')).toHaveText('—')
    await expect(page.locator('#characters-page')).not.toContainText('opaque private transport diagnostic')
    await expect(page.locator('#character-status')).toHaveText('')
    expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBe(saved)
  })

  test(`SP missing-capability explanations remain unavailable without a request (${theme})`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Production renderer negative controls only')
    await setup(page, theme, false)
    const saved = await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
    await expect(page.locator('#character-skill-points strong')).toHaveText('—')
    await expect(page.locator('#character-skill-points')).toHaveAttribute('title', hint('en', 'characters.pointsUnavailable', false))
    await expect(page.locator('#character-skill-points')).toHaveAttribute('aria-busy', 'false')
    await expect(page.locator('#character-skill-points')).toHaveAccessibleDescription(hint('en', 'characters.pointsUnavailable', false))
    for (const id of [255, 256]) {
      await expect(group(page, id)).toHaveAttribute('title', hint('en', 'characters.pointsUnavailable', false))
      await expect(group(page, id)).toHaveAccessibleDescription(hint('en', 'characters.pointsUnavailable', false))
      await expect(group(page, id).locator('.group-skill-sp')).toHaveText(t('en', 'characters.groupPoints', { points: '—' }))
    }
    expect(await calls(page)).toEqual([])
    expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBe(saved)
  })
}
