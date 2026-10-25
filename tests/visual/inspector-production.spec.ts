import { expect, test } from '@playwright/test'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { t } from '../../src/lib/i18n/keyed/messages'
import type { FitInput } from '../../src/lib/engine/types'

test('production inspector never constructs a mock or displays invented numerical results', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'new', 'Production inspector boundary only')
  const buildRoot = resolve('dist')
  for (const script of readdirSync(resolve(buildRoot, 'assets')).filter(name => name.endsWith('.js'))) {
    // Match the mock client's issue message, not the existing library's unavailable-price tooltip.
    expect(readFileSync(resolve(buildRoot, 'assets', script), 'utf8')).not.toMatch(/message:\s*["']演示模式：尚未接入计算引擎["']/)
  }
  const remoteRequests: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).origin !== 'http://built-inspector.test') remoteRequests.push(request.url())
  })
  await page.route('http://built-inspector.test/**', async route => {
    const pathname = new URL(route.request().url()).pathname
    const asset = resolve(buildRoot, '.' + (pathname === '/' ? '/index.html' : pathname))
    if (!asset.startsWith(buildRoot + sep)) { await route.abort(); return }
    await route.fulfill({ path: asset })
  })
  await page.goto('http://built-inspector.test/#library')
  await page.locator('.library-row').first().click()
  await expect(page.locator('#engine-status')).toHaveText('计算不可用 · 当前数据不可用')
  await expect(page.locator('.inspector .notice')).toHaveText('尚未接入可用计算结果，不会修改存档')
  await expect(page.locator('.inspector')).not.toContainText(/演示模式|静态估算|参考环境|\b0\b/)
  await expect(page.locator('#ship-stats')).toContainText('资源、属性与估价暂不可用')
  await expect(page.locator('.inspector progress')).toHaveCount(0)
  await page.locator('#ship img').evaluate(async (image: HTMLImageElement) => image.decode())
  await page.reload()
  await expect(page.locator('#engine-status')).toContainText('计算不可用')
  // Production retains its canonical fallback, never the DEV localized companion.
  await page.evaluate(() => localStorage.setItem('fitlab-language', 'ja'))
  await page.reload()
  await expect(page.locator('.ship-label')).toHaveText('Rifter')
  await expect(page.locator('.ship-caption')).toContainText('Rifter')
  await expect(page.locator('#ship img')).toHaveAttribute('alt', 'Rifter')
  await expect(page.locator('#ship')).toHaveAccessibleName(t('ja', 'catalog.shipAction', { name: 'Rifter' }))
  await page.locator('#ship').focus(); await page.keyboard.press('Shift+F10')
  await expect(page.locator('.ship-menu .menu-title')).toHaveText('Rifter')
  await expect(page.locator('#resources')).toBeEmpty()
  expect(remoteRequests).toEqual([])
})

for (const production of [false, true]) for (const id of [587, 670, 22448, 91174]) {
  test(`Inspector injected Host wins for ${id}, including absent/empty maps (production=${production})`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Synthetic Host selection only, never live Host acceptance')
    const pageErrors: string[] = []
    page.on('pageerror', error => pageErrors.push(error.message))
    await page.addInitScript(id => {
      localStorage.setItem('fitlab-language', 'ja')
      const mode = localStorage.getItem('inspector-host-mode') ?? 'absent'
      const ok = (result: unknown) => ({ ok: true, result })
      const type = { typeId: id, name: `Host identity ${id}`, groupId: 25, categoryId: 6, published: true,
        ...(mode === 'absent' ? {} : { names: mode === 'malformed' ? { en: 7 } : mode === 'empty' ? {} : mode === 'explicit-empty'
          ? { en: `Host map ${id}`, ja: '' } : { en: `Host map ${id}` },
        groupNames: {}, categoryNames: {} }) }
      const fit = { id: `inspector-public-${id}`, name: 'Opaque {name} <b>$&', characterName: '', notes: '', tags: [],
        revision: 1, updatedAt: '2026-10-01T00:00:00Z',
        request: { schemaVersion: 'fit-eval-v1', hullTypeId: id, modules: [], drones: [], cargo: [],
          implants: [], boosters: [], skills: { levels: {}, defaultLevel: 0 } } satisfies FitInput & { schemaVersion: 'fit-eval-v1' } }
      const library = { version: 1, fits: [fit], selectedId: fit.id }
      const calls = { type: [] as number[] }
      Object.assign(window, { inspectorBoundaryCalls: calls, fitlabPersonalFits: {
        list: async () => ({ ok: true, library }), select: async () => ({ ok: true, library }),
      }, fitlabEngine: {
        engineInfo: async () => ok({ schemaVersion: 'fit-eval-v1', engineVersion: 'inspector-selection-fixture', dataBuild: 3503375,
          dataSourceSha256: 'selection-fixture', unsupported: [], categories: [{ categoryId: 6,
            groups: [{ groupId: 25, name: 'Host group', published: true }] }] }),
        searchCatalog: async () => ok({ total: 0, offset: 0, types: [] }),
        catalogType: async ({ typeId }: { typeId: number }) => {
          calls.type.push(typeId)
          if (mode === 'unavailable') return { ok: false, error: { code: 'ENGINE_UNAVAILABLE', message: 'Selection fixture only' } }
          return ok({ type: { ...type, typeId }, groupName: 'Host group', rack: null, attributes: {}, requiredSkills: [] })
        },
        evaluateFit: async () => ({ ok: false, error: { code: 'ENGINE_UNAVAILABLE', message: 'Selection fixture only' } }),
      } })
    }, id)
    if (production) {
      const root = resolve('dist')
      await page.route('http://built-inspector.test/**', async route => {
        const pathname = new URL(route.request().url()).pathname
        const asset = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname))
        if (!asset.startsWith(root + sep)) return route.abort()
        await route.fulfill({ path: asset })
      })
    }
    await page.goto(production ? 'http://built-inspector.test/#fitting' : '/#fitting')
    for (const mode of ['absent', 'empty', 'partial', 'explicit-empty', 'unavailable', 'malformed']) {
      if (mode !== 'absent') {
        await page.evaluate(mode => localStorage.setItem('inspector-host-mode', mode), mode)
        await page.reload()
      }
      const available = !['unavailable', 'malformed'].includes(mode)
      const name = mode === 'explicit-empty' ? '' : mode === 'partial' ? `Host map ${id}`
        : !available ? t('ja', 'catalog.itemUnavailable', { typeId: id }) : `Host identity ${id}`
      await expect(page.locator('#editor-page h1')).toHaveText('Opaque {name} <b>$&')
      await expect.poll(() => page.locator('.ship-caption').evaluate(element => element.firstChild?.textContent ?? '')).toBe(name)
      await expect(page.locator('.ship-label')).toHaveText(available ? `Host identity ${id}` : '')
      await expect(page.locator('#ship')).toHaveAccessibleName(t('ja', 'catalog.shipAction', { name }))
      if (id === 587) await expect(page.locator('#ship img')).toHaveAttribute('alt', name)
      await page.locator('#ship').focus(); await page.keyboard.press('Shift+F10')
      await expect(page.locator('.ship-menu .menu-title')).toHaveText(name)
      await page.keyboard.press('Escape'); await expect(page.locator('#ship')).toBeFocused()
      await expect(page.locator('#resources')).toBeEmpty()
      if (available) {
        // Inspector/Library/layout share the real adapter's successful per-type promise cache.
        const calls = await page.evaluate(() => (window as unknown as { inspectorBoundaryCalls: { type: number[] } }).inspectorBoundaryCalls.type)
        expect(calls.filter(value => value === id)).toHaveLength(1)
      }
    }
    expect(pageErrors).toEqual([])
  })
}
