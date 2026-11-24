import { expect, test, type Page } from '@playwright/test'
import { resolve, sep } from 'node:path'
import { CHARACTER_KEY } from '../../src/lib/characters/model'
import { t } from '../../src/lib/i18n/keyed/messages'
import { languages, type Language } from '../../src/lib/i18n/languages'

// Explicit synthetic IPC replies exercise the production renderer adapter, not real-Host acceptance.
const errors = new WeakMap<Page, string[]>()
async function setup(page: Page) {
  errors.set(page, [])
  page.on('pageerror', error => errors.get(page)!.push(error.message))
  const root = resolve('dist')
  await page.addInitScript(key => {
    localStorage.setItem('fitlab-language', 'en')
    const controls = { calls: 0, denyWrite: false, staleAdjustment: false }
    Object.assign(window, { localSkillControls: controls })
    const set = Storage.prototype.setItem
    Storage.prototype.setItem = function(name, value) {
      if (name === key && controls.denyWrite) throw new Error('synthetic denied')
      return set.call(this, name, value)
    }
    const skills = [3300, 3302].map(typeId => ({ typeId, groupId: 255, categoryId: 16, published: true,
      name: `Synthetic skill ${typeId}`, names: { en: `Official ${typeId}`, zh: `官方 ${typeId}` },
      groupNames: { en: 'Official group', zh: '官方组' }, categoryNames: { en: 'Skill' } }))
    const success = (result: unknown) => { controls.calls++; return Promise.resolve({ ok: true as const, result }) }
    Object.assign(window, { fitlabEngine: {
      engineInfo: () => success({ schemaVersion: 'fit-eval-v1', engineVersion: '0.1.0', dataBuild: 3503375,
        dataSourceSha256: 'a'.repeat(64), unsupported: [], categories: [{ categoryId: 16,
          groups: [{ groupId: 255, name: 'Official group', published: true }] }] }),
      searchCatalog: (params: { categoryId?: number; offset?: number }) => success({ total: params.categoryId === 16 ? 2 : 0,
        offset: params.offset ?? 0, types: params.categoryId === 16 ? skills.slice(params.offset ?? 0, (params.offset ?? 0) + 1) : [] }),
      catalogType: () => { throw new Error('unexpected synthetic catalog detail') },
      catalogCharges: () => success({ total: 0, offset: 0, types: [] }),
      evaluateFit: () => success({ schemaVersion: 'fit-eval-v1', engineVersion: '0.1.0', dataBuild: 3503375,
        items: {}, stats: {}, issues: [], unsupported: ['cap.stability', 'damage.applied', 'fighters'] }),
      adjustSkillPrerequisites: (request: { schemaVersion: string; dataBuild: number; dataSourceSha256: string }) => success({
        schemaVersion: request.schemaVersion,
        engineVersion: '0.1.0',
        dataBuild: request.dataBuild + (controls.staleAdjustment ? 1 : 0),
        dataSourceSha256: request.dataSourceSha256,
        semantics: 'raiseSelectedPrerequisites',
        profile: { defaultLevel: 0, levels: { 3302: 1, 3300: 1 } },
        evaluatedTypeIds: [3300, 3302],
        raisedSkills: [{ typeId: 3300, fromLevel: 0, toLevel: 1, wasExplicit: false }],
        unavailable: [{ typeId: 3302, slot: 2, reason: 'incompletePair' }],
        complete: false,
      }),
    } })
  }, CHARACTER_KEY)
  await page.route('https://images.evetech.net/**', route => route.abort())
  // .localhost is a trustworthy origin for the unchanged production crypto.randomUUID API.
  await page.route('http://local-skills.localhost/**', async route => {
    const pathname = new URL(route.request().url()).pathname
    const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname))
    if (!file.startsWith(root + sep)) return route.abort()
    await route.fulfill({ path: file })
  })
  await page.goto('http://local-skills.localhost/#characters')
  expect(await page.evaluate(() => typeof crypto.randomUUID)).toBe('function')
  await expect(page.locator('#character-skill-count')).toHaveText(t('en', 'characters.learnedCount', { count: 0 }))
}
async function create(page: Page) {
  await page.locator('#character-add').click()
  await page.getByRole('menuitem', { name: t('en', 'characters.newCustom'), exact: true }).click()
  await page.getByRole('textbox', { name: t('en', 'characters.name'), exact: true }).fill('Synthetic manual snapshot')
  await page.getByRole('button', { name: t('en', 'characters.create'), exact: true }).click()
}
const level = (page: Page, id: number, n: number) => page.locator(`[data-skill-type-id="${id}"] .skill-level-box`).nth(n - 1)

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'Production local-comparison renderer only')
  await setup(page)
})
test.afterEach(async ({ page }) => { expect(errors.get(page) ?? []).toEqual([]) })
test('production local levels retain explicit zero without prerequisite changes across save and reload', async ({ page }) => {
  await page.locator('[data-id="all5"]').click()
  await page.locator('#skill-search').fill('3300')
  await expect(level(page, 3300, 5)).toBeDisabled()
  await create(page)
  await page.getByRole('button', { name: t('en', 'characters.preset', { level: 'V' }), exact: true }).click()
  await page.locator('#skill-search').fill('3300')
  await level(page, 3300, 3).click()
  await expect(page.locator('#character-status')).toHaveText(t('en', 'characters.manualNotice'))
  await level(page, 3300, 3).click() // Explicit zero, not deletion under default5.
  await page.locator('#skill-search').fill('3302')
  await level(page, 3302, 2).click()
  await page.locator('#character-save').click()
  await expect(page.locator('#character-status')).toHaveText(t('en', 'characters.saved'))
  const raw = await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
  const saved = JSON.parse(raw!)
  expect(saved.characters[0].profile).toEqual({ defaultLevel: 5, levels: { 3300: 0, 3302: 2 } })
  await page.reload()
  await page.locator(`[data-id="${saved.characters[0].id}"]`).click()
  await page.locator('#skill-search').fill('3300')
  await expect(level(page, 3300, 1)).toHaveAttribute('aria-pressed', 'false')
  await page.locator('#skill-search').fill('3302')
  await expect(level(page, 3302, 2)).toHaveAttribute('aria-pressed', 'true')
  await expect(level(page, 3302, 3)).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('#character-skill-points strong')).toHaveText('—')
  await expect(page.locator('.source-note')).toHaveText(t('en', 'characters.manualNotice'))
})
test('production local comparison notice localizes without RPC or profile changes', async ({ page }) => {
  await create(page)
  await page.locator('#skill-search').fill('3300'); await level(page, 3300, 4).click()
  await page.locator('#character-save').click()
  const before = await page.evaluate(key => ({ raw: localStorage.getItem(key), calls: (window as any).localSkillControls.calls }), CHARACTER_KEY)
  await page.getByRole('link', { name: t('en', 'header.settings'), exact: true }).click()
  for (const locale of Object.keys(languages) as Language[]) {
    await page.locator('#settings-language').selectOption(locale)
    await expect(page.locator('.source-note')).toHaveText(t(locale, 'characters.manualNotice'))
    await expect(page.locator('#character-skill-points strong')).toHaveText('—')
  }
  expect(await page.evaluate(key => ({ raw: localStorage.getItem(key), calls: (window as any).localSkillControls.calls }), CHARACTER_KEY)).toEqual(before)
})
test('failed local snapshot save retains both the prior saved profile and the edited draft', async ({ page }) => {
  await create(page)
  await page.locator('#skill-search').fill('3300'); await level(page, 3300, 2).click()
  await page.locator('#character-save').click()
  const before = await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
  await page.locator('.character-person[data-id^="none"]').click()
  const id = JSON.parse(before!).characters[0].id
  await page.locator(`[data-id="${id}"]`).click({ button: 'right' })
  await page.getByRole('menuitem', { name: t('en', 'characters.edit'), exact: true }).click()
  await page.locator('#skill-search').fill('3300'); await level(page, 3300, 5).click()
  await page.evaluate(() => { (window as any).localSkillControls.denyWrite = true })
  await page.locator('#character-save').click()
  await expect(page.locator('#character-status')).toHaveText(t('en', 'characters.storageFailed'))
  await expect(level(page, 3300, 5)).toHaveAttribute('aria-pressed', 'true')
  expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBe(before)
  await page.evaluate(() => { (window as any).localSkillControls.denyWrite = false })
  await page.locator('#character-save').click()
  await expect(page.locator('#character-status')).toHaveText(t('en', 'characters.saved'))
})

test('prerequisite receipts stay in their draft through stale response, cancel, save and reentry', async ({ page }) => {
  const raw = () => page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
  await create(page)
  await page.locator('#skill-search').fill('3300')
  await level(page, 3300, 3).click()
  await page.locator('#character-save').click()
  await expect(page.locator('#character-status')).toHaveText(t('en', 'characters.saved'))
  const first = await raw()
  await create(page)

  const mode = page.locator('#skill-adjust-prerequisites')
  const receipt = page.locator('#skill-adjustment')
  await expect(mode).not.toBeChecked()
  await mode.check()
  await page.locator('#skill-search').fill('3302')
  await page.evaluate(() => { (window as any).localSkillControls.staleAdjustment = true })
  await level(page, 3302, 1).click()
  await expect(page.locator('#character-status')).toHaveText(t('en', 'characters.selectionFailed'))
  await expect(level(page, 3302, 1)).toHaveAttribute('aria-pressed', 'false')
  await expect(receipt).toHaveCount(0)
  expect(await raw()).toBe(first)

  await page.evaluate(() => { (window as any).localSkillControls.staleAdjustment = false })
  await level(page, 3302, 1).click()
  await expect(receipt.locator('summary')).toHaveText(t('en', 'characters.prerequisiteReceipt', { raised: 1, unavailable: 1 }))
  await receipt.locator('summary').click()
  await expect(receipt.getByText('incompletePair #2', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: t('en', 'characters.endEdit'), exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: t('en', 'workbenchTitle.cancel'), exact: true }).click()
  await expect(level(page, 3302, 1)).toHaveAttribute('aria-pressed', 'true')
  expect(await raw()).toBe(first)

  await page.locator('#character-save').click()
  await expect(page.locator('#character-status')).toHaveText(t('en', 'characters.saved'))
  const saved = JSON.parse((await raw())!).characters
  expect(saved).toHaveLength(2)
  expect(saved[0]).toEqual(JSON.parse(first!).characters[0])
  expect(saved[1].profile).toEqual({ defaultLevel: 0, levels: { 3300: 1, 3302: 1 } })
  await page.reload()
  await page.locator(`[data-id="${saved[1].id}"]`).click({ button: 'right' })
  await page.getByRole('menuitem', { name: t('en', 'characters.edit'), exact: true }).click()
  await expect(mode).not.toBeChecked()
  await expect(receipt).toHaveCount(0)
  await page.locator('#skill-search').fill('3300')
  await expect(level(page, 3300, 1)).toHaveAttribute('aria-pressed', 'true')
})
