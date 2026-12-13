import { expect, test, type Page } from '@playwright/test'
import { t } from '../../src/lib/i18n/keyed/messages'
import { languages, type Language } from '../../src/lib/i18n/languages'

// Synthetic response sentinels distinguish identities, not engine numerical evidence.
interface Control { evaluations: number; release: () => void; version: number }
async function arrange(page: Page, theme: string) {
  await page.addInitScript(theme => {
    localStorage.setItem('fitlab-language', 'en')
    localStorage.setItem('fitlab.theme', theme)
  }, theme)
  await page.route('https://images.evetech.net/**', route => route.abort())
  await page.goto('/#library')
  await page.locator('.library-row').first().click()
  await page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const state = (window as unknown as { details: Control }).details = { evaluations: 0, release: () => {}, version: 0 } as Control
    const available = <T,>(value: T) => ({ status: 'available', value })
    const build = { engineVersion: 'SYNTHETIC', dataBuild: 3503375 }
    const attributes = Object.fromEntries(Array.from({ length: 36 }, (_, n) => [51 + n, 777]))
    const attributeInfo = Object.fromEntries(Object.keys(attributes).map(id => [id, {
      name: 'sample', displayName: { en: 'Synthetic ' + id }, unitId: null, unit: null,
    }]))
    const catalog = Object.create(workbench.catalogClient)
    Object.defineProperty(catalog, 'source', { value: 'engine' })
    catalog.info = async () => build
    catalog.layout = async () => available({ source: 'engine', racks: { high: 2, med: 0, low: 0, rig: 0, sub: 0 } })
    catalog.type = async (typeId: number) => available({ typeId, name: 'Sample ' + typeId,
      englishName: 'Sample ' + typeId, groupId: 1, path: [], attributes, attributeInfo })
    catalog.rack = async () => available('high')
    catalog.charges = async () => available([12608])
    workbench.catalogClient = catalog
    workbench.fitting.input.modules = [0, 1].map(index => ({
      typeId: 2889, index, rack: 'high', state: 'online', chargeTypeId: 12608,
    }))
    workbench.fitting.drones = [{ typeId: 2454, index: 0, count: 1, active: 1 }]
    workbench.engineClient = { evaluateFit: async () => {
      state.evaluations++
      state.version = workbench.computation.inputVersion
      await new Promise<void>(resolve => { state.release = resolve })
      return { ...build, schemaVersion: 'fit-eval-v1', unsupported: ['fighters'],
        stats: { 'dps.total': 999 }, issues: [{ severity: 'error', path: 'high:1', code: 'SAMPLE', message: 'Diagnostic' }],
        items: { ship: { 51: 10 }, 'high:0': { 51: 0 }, 'high:1': { 51: 42 },
          'high:0/charge': { 51: 17 }, 'high:1/charge': { 999: 81 }, 'drone:0': { 51: 23 } } }
    } }
  })
  await expect(page.locator('.slot[data-rack="high"] .module[data-fitted-type-id="2889"]')).toHaveCount(2)
}

async function snapshot(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const { evaluations, version } = (window as unknown as { details: Control }).details
    return { evaluations, version, data: JSON.stringify([workbench.input, workbench.fit, workbench.past, workbench.future,
      workbench.revision, workbench.dirty, { ...localStorage }]) }
  })
}

async function slot(page: Page, index: number, kind = 'module') {
  const origin = page.locator(`.slot[data-rack="high"][data-index="${index}"] .${kind}`)
  await origin.click({ button: 'right' })
  await page.getByRole('menuitem', { name: t('en', 'slots.showInfo'), exact: true }).click()
  return origin
}

for (const theme of ['dark', 'light']) {
  test(`committed item instances, pending choice, locale and bounds (${theme})`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Current UI only')
    await arrange(page, theme)
    const before = await snapshot(page)
    expect(before.evaluations).toBe(1)
    const panel = page.locator('#info-window')
    const computed = panel.locator('[data-info-tab="computed"]')
    const base = panel.locator('[data-info-tab="base"]')
    const check = async (path: string, value: string) => {
      const pane = panel.locator(`[data-item-path="${path}"]`)
      await expect(pane).toHaveAttribute('data-input-version', String(before.version))
      await expect(pane.locator('[data-attribute-id="51"] dd')).toHaveText(value)
      await expect(pane.locator('[data-attribute-id="52"] dd')).toHaveText(t('en', 'fit.unavailable'))
      await expect(pane).toContainText(t('en', 'itemInfo.snapshotDiagnostic'))
    }
    await slot(page, 1)
    await expect(base).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('Escape')
    const origin = await slot(page, 0)
    await base.click()
    await expect(panel.locator('[data-attribute-id="51"] td').nth(1)).toHaveText('777')
    await panel.evaluate(element => { element.scrollTop = 90 })
    await page.evaluate(() => (window as unknown as { details: Control }).details.release())
    await expect(computed).toBeVisible()
    await expect(base).toHaveAttribute('aria-pressed', 'true')
    expect(await panel.evaluate(element => element.scrollTop)).toBe(90)
    await computed.click()
    await check('high:0', '0')
    const row = panel.locator('[data-item-path="high:0"] [data-attribute-id="51"]')
    await expect(row).toHaveCSS('padding-top', '9px')
    await expect(row).toHaveCSS('padding-bottom', '9px')
    const muted = await panel.locator('[data-item-path="high:0"] .profile-note').first().evaluate(node => getComputedStyle(node).color)
    await expect(row.locator('dt')).toHaveCSS('color', muted)
    await page.keyboard.press('Escape')
    await expect(origin).toBeFocused()
    await slot(page, 1)
    await check('high:1', '42')
    await page.keyboard.press('Escape')
    await slot(page, 0, 'ammo')
    await check('high:0/charge', '17')
    await page.keyboard.press('Escape')
    await slot(page, 1, 'ammo')
    await expect(base).toHaveAttribute('aria-pressed', 'true')
    await expect(panel).toContainText(t('en', 'itemInfo.snapshotUnavailable'))
    await expect(computed).toHaveCount(0)
    await page.keyboard.press('Escape')
    const drone = page.locator('[data-bay="drone"] .bay-config-item [role="button"]')
    const menu = page.locator('.fitting-menu')
    const details = menu.getByRole('menuitem', { name: t('en', 'slots.showInfo'), exact: true })
    await drone.click({ button: 'right' })
    await expect(menu.getByRole('menuitem')).toHaveCount(3)
    await expect(menu.getByRole('menuitem', { name: t('en', 'catalog.locateItem') })).toBeFocused()
    await expect(menu.getByRole('menuitem', { name: t('en', 'slots.removeItem', { name: 'Sample 2454' }) })).toBeVisible()
    await expect(panel).toHaveCount(0)
    await details.click()
    await check('drone:0', '23')
    await page.keyboard.press('Escape')
    await expect(drone).toBeFocused()
    await drone.press('Shift+F10')
    await page.keyboard.press('ArrowDown')
    await expect(details).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(drone).toBeFocused()
    await drone.press('Shift+F10')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await check('drone:0', '23')
    expect(await snapshot(page)).toEqual(before)
    await page.setViewportSize({ width: 370, height: 480 })
    await panel.evaluate(element => { element.scrollTop = 64 })
    for (const locale of Object.keys(languages) as Language[]) {
      await page.evaluate(async locale => {
        const path = '/src/lib/settings/language.svelte.ts'
        const { language } = await import(/* @vite-ignore */ path)
        language.set(locale)
      }, locale)
      await expect(computed).toHaveText(t(locale, 'itemInfo.tabFitted'))
      await expect(computed).toHaveAttribute('aria-pressed', 'true')
      await expect(panel.locator('[data-attribute-id="51"] dd')).toHaveText('23')
      await expect.poll(() => panel.evaluate(element => {
        const rect = element.getBoundingClientRect()
        return element.scrollTop === 64 && rect.left >= 8 && rect.top >= 8 &&
          rect.right <= innerWidth - 8 && rect.bottom <= innerHeight - 8
      })).toBe(true)
    }
    expect((await snapshot(page)).evaluations).toBe(1)
    // Replacing the catalog alone also retires the reading.
    await page.evaluate(async () => {
      const path = '/src/lib/workbench/store.svelte.ts'
      const { workbench } = await import(/* @vite-ignore */ path)
      workbench.catalogClient = Object.create(workbench.catalogClient)
    })
    await expect(panel).toHaveCount(0)
  })
}
