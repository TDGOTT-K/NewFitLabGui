import { expect, test, type Page } from '@playwright/test'
import { resolve, sep } from 'node:path'
import { CHARACTER_KEY, type CharacterStorage } from '../../src/lib/characters/model'
import { t } from '../../src/lib/i18n/keyed/messages'

// Synthetic public metadata and local profiles only; not Host admission or SP evidence.
const saved: CharacterStorage = { folders: [], characters: [
  { id: 'catalog-alpha', name: 'Synthetic Alpha', folder: '', profile: { defaultLevel: 0, levels: { 3300: 3 } } },
  { id: 'catalog-beta', name: 'Synthetic Beta', folder: '', profile: { defaultLevel: 5, levels: { 3300: 0 } } },
] }
const raw = JSON.stringify(saved)
interface CatalogControls { calls: number; release(empty?: boolean): void; reject(): void }
declare global { interface Window { catalogStateFixture: CatalogControls } }
const errors = new WeakMap<Page, string[]>()
const area = (page: Page) => page.locator('#character-skills')
const message = (page: Page) => area(page).locator('.pilot-empty')
const select = (page: Page, id: string) => page.locator(`.character-person[data-id="${id}"]`).click()
const count = (page: Page, value: number) => expect(page.locator('#character-skill-count')).toHaveText(t('en', 'characters.learnedCount', { count: value }))
const unchanged = async (page: Page) => expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBe(raw)

async function setup(page: Page) {
  errors.set(page, [])
  page.on('pageerror', error => errors.get(page)!.push(error.message))
  await page.addInitScript(({ key, raw }) => {
    localStorage.setItem('fitlab-language', 'en')
    if (!sessionStorage.getItem('catalog-state-seeded')) {
      localStorage.setItem(key, raw)
      sessionStorage.setItem('catalog-state-seeded', 'yes')
    }
    let mode = sessionStorage.getItem('catalog-state-mode') ?? 'held'
    let release!: () => void, reject!: (error: Error) => void
    const gate = new Promise<void>((resolve, fail) => { release = resolve; reject = fail })
    if (mode !== 'held') release()
    const controls: CatalogControls = { calls: 0,
      release(empty = false) {
        mode = empty ? 'empty' : 'ready'
        sessionStorage.setItem('catalog-state-mode', mode)
        release()
      },
      reject() { reject(new Error('Synthetic catalog transport rejection')) },
    }
    window.catalogStateFixture = controls
    const skills = [3300, 3302].map(typeId => ({ typeId, groupId: 255, categoryId: 16, published: true,
      name: `Synthetic skill ${typeId}`, names: { en: `Synthetic skill ${typeId}` },
      groupNames: { en: 'Synthetic group' }, categoryNames: { en: 'Synthetic category' } }))
    const success = (result: unknown) => ({ ok: true as const, result })
    const unavailable = async () => ({ ok: false as const,
      error: { code: 'ENGINE_UNAVAILABLE', message: 'Synthetic presentation fixture: computation unavailable' } })
    const bridge = {
      engineInfo: async () => success({ schemaVersion: 'fit-eval-v1', engineVersion: 'synthetic', dataBuild: 3503375,
        dataSourceSha256: 'synthetic', unsupported: [], categories: [{ categoryId: 16,
          groups: [{ groupId: 255, name: 'Synthetic group', published: true }] }] }),
      searchCatalog: async (params: { categoryId?: number; offset?: number }) => {
        if (params.categoryId !== 16) return success({ total: 0, offset: params.offset ?? 0, types: [] })
        controls.calls++
        await gate
        const items = mode === 'empty' ? [] : skills
        return success({ total: items.length, offset: params.offset ?? 0, types: items.slice(params.offset ?? 0) })
      },
      catalogType: unavailable, catalogCharges: unavailable, evaluateFit: unavailable,
    }
    Object.assign(window, { fitlabEngine: bridge })
  }, { key: CHARACTER_KEY, raw })
  const root = resolve('dist')
  await page.route('https://images.evetech.net/**', route => route.abort())
  await page.route('http://catalog-state.localhost/**', async route => {
    const pathname = new URL(route.request().url()).pathname
    const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname))
    if (!file.startsWith(root + sep)) return route.abort()
    await route.fulfill({ path: file })
  })
  await page.goto('http://catalog-state.localhost/#characters')
  await expect(page.locator('.character-person')).toHaveCount(4)
  await expect.poll(() => page.evaluate(() => window.catalogStateFixture.calls)).toBe(1)
}

async function pending(page: Page) {
  await expect(area(page)).toHaveAttribute('aria-busy', 'true')
  await expect(message(page)).toHaveText(t('en', 'catalog.loading'))
  await expect(area(page).getByText(t('en', 'characters.empty'), { exact: true })).toHaveCount(0)
  await expect(area(page).locator('.character-skill')).toHaveCount(0)
}

async function reenter(page: Page) {
  await page.getByRole('link', { name: t('en', 'shell.library'), exact: true }).click()
  await page.getByRole('link', { name: t('en', 'shell.characters'), exact: true }).click()
}

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'Production catalog presentation only')
  await setup(page)
})
test.afterEach(async ({ page }) => { expect(errors.get(page) ?? []).toEqual([]) })

test('delayed catalog keeps selection and known levels usable without a false learned-empty state', async ({ page }) => {
  await select(page, 'catalog-alpha')
  await count(page, 1)
  await pending(page)
  await select(page, 'none')
  await count(page, 0)
  await pending(page)
  await select(page, 'catalog-beta')
  await expect(page.locator('#character-skill-count')).toHaveText(t('en', 'characters.learnedUnknown'))
  await pending(page)
  await page.locator('#skill-search').fill('3300')
  await page.locator('#skills-learned').uncheck()
  await pending(page)
  await select(page, 'catalog-alpha')
  await reenter(page)
  await expect(page.locator('[data-id="catalog-alpha"]')).toHaveAttribute('aria-pressed', 'true')
  await pending(page)
  await unchanged(page)
  await page.evaluate(() => window.catalogStateFixture.release())
  await expect(area(page)).toHaveAttribute('aria-busy', 'false')
  await expect(message(page)).toHaveCount(0)
  await count(page, 1)
  await page.locator('#skill-search').fill('3300')
  const levels = area(page).locator('[data-skill-type-id="3300"] .skill-level-box')
  await expect(levels.nth(2)).toHaveAttribute('aria-pressed', 'true')
  await expect(levels.nth(3)).toHaveAttribute('aria-pressed', 'false')
  await select(page, 'catalog-beta')
  await count(page, 1)
  await expect(area(page).locator('[data-skill-type-id="3300"]')).toHaveCount(0)
  await page.locator('#skill-search').fill('3300')
  await expect(levels.nth(0)).toHaveAttribute('aria-pressed', 'false')
  expect(await page.evaluate(() => window.catalogStateFixture.calls)).toBe(1)
  await unchanged(page)
})

test('rejected catalog stays unavailable without an invented retry; fresh document recovery retains profiles', async ({ page }) => {
  await select(page, 'catalog-alpha')
  await pending(page)
  await page.evaluate(() => window.catalogStateFixture.reject())
  await expect(area(page)).toHaveAttribute('aria-busy', 'false')
  await expect(message(page)).toHaveText(t('en', 'characters.catalogFailed'))
  await expect(area(page).getByText(t('en', 'characters.empty'), { exact: true })).toHaveCount(0)
  await count(page, 1)
  await select(page, 'catalog-beta')
  await select(page, 'catalog-alpha')
  await reenter(page)
  await expect(message(page)).toHaveText(t('en', 'characters.catalogFailed'))
  expect(await page.evaluate(() => window.catalogStateFixture.calls)).toBe(1)
  await unchanged(page)
  // Restore only the synthetic transport for the next document, not an in-place UI retry.
  await page.evaluate(() => window.catalogStateFixture.release())
  await page.reload()
  await select(page, 'catalog-alpha')
  await expect(area(page)).toHaveAttribute('aria-busy', 'false')
  await expect(message(page)).toHaveCount(0)
  await count(page, 1)
  await page.locator('#skill-search').fill('3300')
  await expect(area(page).locator('[data-skill-type-id="3300"] .skill-level-box').nth(2)).toHaveAttribute('aria-pressed', 'true')
  expect(await page.evaluate(() => window.catalogStateFixture.calls)).toBe(1)
  await unchanged(page)
})

for (const emptyCatalog of [true, false]) {
  test(`successful ${emptyCatalog ? 'empty catalog' : 'catalog with no learned rows'} is not pending or unavailable`, async ({ page }) => {
    await select(page, emptyCatalog ? 'catalog-alpha' : 'none')
    await pending(page)
    await page.evaluate(empty => window.catalogStateFixture.release(empty), emptyCatalog)
    await expect(area(page)).toHaveAttribute('aria-busy', 'false')
    await expect(message(page)).toHaveText(t('en', 'characters.empty'))
    await count(page, 0)
    await page.locator('#skills-learned').uncheck()
    if (emptyCatalog) await expect(message(page)).toHaveText(t('en', 'characters.empty'))
    else {
      await expect(message(page)).toHaveCount(0)
      await page.locator('#skill-search').fill('3300')
      await expect(area(page).locator('[data-skill-type-id="3300"] .skill-level-box').nth(0)).toHaveAttribute('aria-pressed', 'false')
    }
    expect(await page.evaluate(() => window.catalogStateFixture.calls)).toBe(1)
    await unchanged(page)
  })
}
