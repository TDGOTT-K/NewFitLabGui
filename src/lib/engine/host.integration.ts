import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { fixtureElectron as _electron } from '../../../tests/helpers/fixture-electron'
import { afterEach, describe, expect, it } from 'vitest'
import fixture from '../../../reference/fixture.json'
import officialFixture from '../catalog/official-test-fixture.json'
import { officialName } from '../catalog/localization'
import { languages, type Language } from '../i18n/languages'
import { t } from '../i18n/keyed/messages'
import { decodeCatalogPage, decodeTypeInfo, unwrapHost } from './host-contract'
import { exportV2, decodeFitCodes } from '../share/codec'
import { emptyFitting } from '../workbench/fitting'
import { HostEngineClient } from './client'
import { HostCatalogAdapter } from '../catalog/host'
import { HostCharacterSkillClient } from '../characters/adapter'
import { readImplantSets, verifyImplantSet } from '../loadouts/implant-sets'
import { ALL_FIVE, type FitInput } from './types'
import type { HostBridge, HostReply } from './host-contract'
import type { SkillAdjustment, SkillAdjustmentRequest } from './skill-adjustment'
import { cleanupActiveOwnedElectron, runOwnedElectron } from '../../../tests/helpers/owned-electron'
import lock from '../../../tools/host-artifact-lock.json'

const require = createRequire(import.meta.url)
const { HostTransport, hostOptions } = require('../../../desktop/host-transport.cjs')
const { registerHostIpc } = require('../../../desktop/host-ipc.cjs')
const transports: InstanceType<typeof HostTransport>[] = []
const rifter = (): FitInput => ({ hullTypeId: fixture.fits[0]!.shipId,
  modules: [], drones: [], implants: [], boosters: [], skills: structuredClone(ALL_FIVE) })

function connect() {
  let starts = 0
  const transport = new HostTransport({ ...hostOptions(), spawnProcess: (...args: Parameters<typeof spawn>) => {
    starts++; return spawn(...args)
  } })
  transports.push(transport)
  let invoke!: (event: unknown, operation: string, params: unknown) => Promise<HostReply>
  registerHostIpc({ handle: (_channel: string, handler: typeof invoke) => { invoke = handler } }, transport, () => true)
  const call = (operation: string, params = {}) => invoke({}, operation, params)
  const bridge: HostBridge = {
    evaluateFit: params => call('evaluateFit', params), engineInfo: () => call('engineInfo'),
    searchCatalog: params => call('searchCatalog', params), catalogType: params => call('catalogType', params),
    catalogCharges: params => call('catalogCharges', params),
    adjustSkillPrerequisites: params => call('adjustSkillPrerequisites', params),
  }
  return { transport, bridge, starts: () => starts }
}
afterEach(async () => {
  transports.splice(0).forEach(transport => transport.dispose())
  await cleanupActiveOwnedElectron()
})

describe('real NewFitlab fit-eval-v1 stdio', () => {
  it('checks real Host I-IV comparison prerequisite receipts before roster writes', async () => {
    const { bridge, starts } = connect()
    const requests: SkillAdjustmentRequest[] = []
    const request = bridge.adjustSkillPrerequisites!
    const client = new HostCharacterSkillClient({ ...bridge, adjustSkillPrerequisites: params => {
      requests.push(structuredClone(params))
      return request(params)
    } })
    const catalog = await client.catalog()
    if (catalog.status !== 'available') throw new Error('Pinned Host skill catalog unavailable')
    expect(catalog.value.source).toBe('engine')
    const roots = catalog.value.items.map(({ typeId }) => typeId)
    expect(roots).toHaveLength(511)
    expect(new Set(roots).size).toBe(roots.length)

    // Read all four actual receipts before testing completeness. This probe never writes a roster.
    const levels = [1, 2, 3, 4] as const
    const receipts: { level: number; receipt: SkillAdjustment }[] = []
    for (const level of levels) {
      const result = await client.adjustPreset!(level)
      if (result.status !== 'available' || !result.value.adjustment) throw new Error(`Missing prerequisite receipt for level ${level}`)
      receipts.push({ level, receipt: result.value.adjustment })
    }
    expect(requests).toEqual(levels.map(defaultLevel => ({
      schemaVersion: 'skill-prerequisites-v1', dataBuild: lock.dataBuild, dataSourceSha256: lock.dataSourceSha256,
      typeIds: roots, profile: { defaultLevel, levels: {} },
    })))
    expect(starts()).toBe(1)
    for (const { level, receipt } of receipts) {
      expect(receipt, `Prerequisite receipt for level ${level}`).toMatchObject({
        schemaVersion: 'skill-prerequisites-v1', semantics: 'raiseSelectedPrerequisites',
        engineVersion: lock.engineVersion, dataBuild: lock.dataBuild, dataSourceSha256: lock.dataSourceSha256,
        profile: { defaultLevel: level }, complete: true, unavailable: [],
      })
      expect(receipt.evaluatedTypeIds).toEqual(expect.arrayContaining(roots))
    }
  })

  it('verifies complete High-grade Snake membership and declared implant slots against the pinned Host', async () => {
    const { bridge } = connect()
    const catalog = new HostCatalogAdapter(bridge)
    const result = await readImplantSets(catalog, new AbortController().signal)
    expect(result.status).toBe('ready')
    if (result.status !== 'ready') return
    const set = result.sets.find(set => set.key === 'High-grade Snake')
    expect(set?.members.map(({ item, slot }) => [item.englishName, slot])).toEqual(
      ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Omega'].map((suffix, i) => [`High-grade Snake ${suffix}`, i + 1]))
    expect(set?.members[0]?.item.typeId).toBe(19540)
    expect(await verifyImplantSet(catalog, set!)).toBe(true)
  })

  it('authenticates the public localization fixture and English-only missing-locale fallback against the actual Host', async () => {
    const { bridge } = connect()
    const info = unwrapHost(await bridge.engineInfo())
    expect(info).toMatchObject({ dataBuild: officialFixture.dataBuild, dataSourceSha256: officialFixture.dataSourceSha256 })
    for (const sample of officialFixture.items) {
      const raw = decodeTypeInfo(unwrapHost(await bridge.catalogType({ typeId: sample.type.typeId })))
      expect(raw.type).toEqual(sample.type)
      expect(raw.groupName).toBe(sample.groupName)
      expect(raw.rack).toBe(sample.rack)
      expect(raw.requiredSkills).toEqual(sample.requiredSkills)
      expect(raw.attributes).toMatchObject(sample.attributes)
      expect(raw.attributeInfo).toMatchObject(sample.attributeInfo)
      for (const locale of Object.keys(languages) as Language[]) {
        const selected = locale === 'zh-CN' || locale === 'zh-TW' ? 'zh' : locale
        if (locale !== 'zh-TW') expect(officialName(raw.type.names, locale)).toBe(raw.type.names?.[selected] ?? raw.type.names?.en)
      }
    }
    const missing = decodeTypeInfo(unwrapHost(await bridge.catalogType({ typeId: 94152 })))
    expect(missing.type.names).toEqual({ en: 'Abaddon Mandate of Faith SKIN' })
    for (const locale of Object.keys(languages) as Language[]) expect(officialName(missing.type.names, locale)).toBe(missing.type.name)
    const rifter = decodeTypeInfo(unwrapHost(await bridge.catalogType({ typeId: 587 })))
    expect(officialName(rifter.type.names, 'zh-TW')).toBe('裂谷級')
    expect(officialName(rifter.attributeInfo![37]!.displayName, 'de')).toBe('Maximalgeschwindigkeit')
    expect(officialName(rifter.attributeInfo![37]!.unit!.displayName, 'ru')).toBe('м/с')
    expect(officialName(rifter.attributeInfo![11]!.displayName, 'zh-TW')).toBe('能量柵格輸出')
  })

  it('keeps all-language queries, English/typeId ordering, IDs, totals and continuation semantics', async () => {
    const { bridge } = connect(), client = new HostCatalogAdapter(bridge)
    for (const query of ['炮', 'リフ', 'а', 'ü', 'é']) {
      const raw = decodeCatalogPage(unwrapHost(await bridge.searchCatalog({ query, prefix: false, offset: 0, limit: 500 })))
      expect(raw.total).toBeGreaterThan(0)
      expect((await client.search({ query })).items.map(item => item.typeId)).toEqual(raw.types.map(type => type.typeId))
      const page = decodeCatalogPage(unwrapHost(await bridge.searchCatalog({ query, prefix: false, offset: 1, limit: 2 })))
      expect(page.total).toBe(raw.total)
      expect(page.offset).toBe(1)
      expect(page.types).toEqual(raw.types.slice(1, 3))
      const ordered = [...raw.types].sort((a, b) => a.name.toUpperCase() < b.name.toUpperCase() ? -1
        : a.name.toUpperCase() > b.name.toUpperCase() ? 1 : a.typeId - b.typeId)
      expect(raw.types).toEqual(ordered)
    }
    const first = await client.search({ query: '' })
    expect(first.items).toHaveLength(500)
    expect(first.nextOffset).toBe(500)
    const second = await client.search({ query: '', offset: first.nextOffset })
    expect(second.total).toBe(first.total)
    expect(new Set([...first.items, ...second.items].map(item => item.typeId)).size).toBe(1000)
    const charges = await client.search({ query: 'ヘイル', filter: { moduleTypeId: 2889 } })
    expect(charges.items.map(item => item.typeId)).toContain(12608)
    const beyond = decodeCatalogPage(unwrapHost(await bridge.searchCatalog({ query: '', offset: first.total, limit: 500 })))
    expect(beyond.types).toEqual([])
    expect(beyond.total).toBe(first.total)
  })
  it('evaluates the fixed Rifter, preserves Host versions/unavailable stats and ordered cargo', async () => {
    const { transport, bridge, starts } = connect(), client = new HostEngineClient(bridge)
    const input = rifter()
    const [info, result] = await Promise.all([client.info(), client.evaluateFit(input)])
    expect(result.schemaVersion).toBe('fit-eval-v1')
    expect(result.engineVersion).toBe(info.engineVersion)
    expect(result.dataBuild).toBe(info.dataBuild)
    expect(result.items.ship).toBeDefined(); expect(result.items.char).toBeDefined()
    // Locked upstream Rifter all-five golden values; no formulas live in this UI.
    expect(result.stats).toMatchObject({ 'cpu.total': 162.5, 'pg.total': 51.25, 'dps.total': 0 })
    expect(result.issues).toEqual([])
    expect(result.unsupported).toEqual(['cap.stability', 'damage.applied', 'fighters'])
    for (const name of result.unsupported) expect(Object.hasOwn(result.stats, name)).toBe(false)
    const raw = await transport.request('fit.evaluate', { ...input, schemaVersion: 'fit-eval-v1', includeStatInfo: true })
    expect(result).toEqual(raw)
    expect(await client.evaluateFit({ ...input, cargo: [{ typeId: 587, quantity: 2 }, { typeId: 587, quantity: 1 }] }))
      .toEqual(result)
    expect(starts()).toBe(1)
  })

  it('uses actual catalog identities, requirements, compatible charges and gun evaluation', async () => {
    const { bridge, starts } = connect(), catalog = new HostCatalogAdapter(bridge), client = new HostEngineClient(bridge)
    const hull = (await catalog.search({ query: 'Rifter', mode: 'prefix' })).items.find(type => type.typeId === 587)
    expect(hull?.categoryId).toBe(6)
    expect(hull?.path).toEqual(['Category 6', 'Frigate'])
    expect(await catalog.rack(587)).toMatchObject({ status: 'unavailable' })
    expect(await catalog.requirements(587)).toMatchObject({ status: 'available', value: expect.arrayContaining([{ typeId: 3329, level: 1 }]) })
    const gun = (await catalog.search({ query: '200mm AutoCannon II' })).items.find(type => type.name === '200mm AutoCannon II')!
    expect(gun.typeId).toBe(2889)
    expect(await catalog.rack(gun.typeId)).toEqual({ status: 'available', value: 'high' })
    const charge = (await catalog.search({ query: 'Hail S', filter: { moduleTypeId: gun.typeId } })).items[0]!
    expect(charge.typeId).toBe(12608)
    const loaded = await client.evaluateFit({ ...rifter(), modules: [{ rack: 'high', index: 0,
      typeId: gun.typeId, state: 'active', chargeTypeId: charge.typeId }] })
    expect(loaded.items['high:0']).toBeDefined(); expect(loaded.items['high:0/charge']).toBeDefined()
    expect(loaded.stats['dps.total']).toBeGreaterThan(0)
    expect(loaded.issues).toEqual([])
    expect(starts()).toBe(1)
  })

  it('surfaces real invalid-params errors and recovers on the same child', async () => {
    const { bridge, starts } = connect(), client = new HostEngineClient(bridge)
    await expect(client.evaluateFit({ ...rifter(), hullTypeId: -1 })).rejects.toMatchObject({ code: -32602 })
    await expect(client.evaluateFit(rifter())).resolves.toMatchObject({ schemaVersion: 'fit-eval-v1', issues: [] })
    expect(starts()).toBe(1)
  })

  it('rejects pending and subsequent calls after actual process termination', async () => {
    const { transport, bridge, starts } = connect(), client = new HostEngineClient(bridge)
    await client.info()
    const request = client.evaluateFit(rifter())
    const rejected = expect(request).rejects.toMatchObject({ code: expect.stringMatching(/^ENGINE_(EXIT|EOF)$/) })
    transport.child.kill()
    await rejected
    await expect(client.info()).rejects.toMatchObject({ code: expect.stringMatching(/^ENGINE_(EXIT|EOF)$/) })
    expect(starts()).toBe(1)
  })

  it('connects the sandboxed Electron renderer through its real preload IPC', async () => {
    const { mkdtempSync, rmSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const fixtureRoot = mkdtempSync(join(tmpdir(), 'newfitlab-host-fixture-'))
    const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
    delete env.ELECTRON_RUN_AS_NODE
    delete env.FITLAB_DEV_URL
    delete env.FITLAB_MARKET_CONSENT
    env.FITLAB_GUI_DATA_ROOT = fixtureRoot
    await runOwnedElectron(() => _electron.launch({ args: ['.'], env }), async app => {
      const page = await app.firstWindow()
      await page.waitForURL('**/dist/desktop.html')
      const desktopUrl = page.url()
      // Keep the packaged file-origin preferences of existing profiles.
      // Probe the previous entry in this fresh synthetic profile, never real state.
      await page.goto(new URL('index.html', desktopUrl).href)
      await page.evaluate(() => localStorage.setItem('fitlab.theme', 'light'))
      await page.goto(desktopUrl)
      expect(await page.evaluate(() => localStorage.getItem('fitlab.theme'))).toBe('light')
      await page.locator('html.light').waitFor()
      await page.evaluate(() => localStorage.removeItem('fitlab.theme'))
      await page.reload()
      await page.waitForLoadState('domcontentloaded')
      const result = await page.evaluate(async input => {
        const bridge = window.fitlabEngine!
        return { info: await bridge.engineInfo(), fit: await bridge.evaluateFit({ ...input, schemaVersion: 'fit-eval-v1' }),
          node: typeof (globalThis as Record<string, unknown>).require, process: typeof (globalThis as Record<string, unknown>).process }
      }, rifter())
      expect(result.node).toBe('undefined'); expect(result.process).toBe('undefined')
      expect(result.info).toMatchObject({ ok: true, result: { schemaVersion: 'fit-eval-v1' } })
      expect(result.fit).toMatchObject({ ok: true, result: { stats: { 'cpu.total': 162.5 }, issues: [] } })
      expect(await page.evaluate(async input => window.fitlabEngine!.evaluateFit({ ...input,
        hullTypeId: -1, schemaVersion: 'fit-eval-v1' }), rifter())).toEqual({ ok: false,
        error: { code: -32602, message: 'NewFitlab rejected the request.' } })
      await page.locator('.library-row').first().click()
      await page.locator('#engine-status').filter({ hasText: t('zh-CN', 'fit.available') }).waitFor()
      await page.locator('#catalog-source').filter({ hasText: 'NewFitlab 引擎目录' }).waitFor()
      expect((await page.locator('.inspector .notice').allTextContents()).join('\n')).not.toContain('演示模式')
      // Catalog input is debounced; choosing the live adapter is not page readiness.
      await page.locator('#count').filter({ hasText: /件$/ }).waitFor()
      expect(await page.locator('#count').textContent()).toMatch(/件$/)
      // A hull remains discoverable through the shared catalog, but not as an installable row.
      const raw = decodeCatalogPage(unwrapHost(await page.evaluate(() => window.fitlabEngine!.searchCatalog({
        query: 'Rifter', prefix: false, offset: 0, limit: 500,
      }))))
      expect(raw.types).toContainEqual(expect.objectContaining({ typeId: 587, categoryId: 6 }))
      await page.locator('#search').fill('Rifter')
      await page.locator('#tree[aria-busy="false"]').waitFor()
      const visible = raw.types.filter(type => type.categoryId !== 6 && type.categoryId !== 16)
      const countKey = raw.types.length < raw.total ? 'catalog.loadedItemCount' : 'catalog.itemCount'
      expect((await page.locator('#count').textContent())?.trim()).toBe(t('zh-CN', countKey, { count: visible.length }))
      const ids = await page.locator('#tree .item').evaluateAll(rows => rows.map(row => Number(row.getAttribute('data-id'))))
      expect(ids.sort()).toEqual(visible.map(type => type.typeId).sort())
      await page.locator('#search').fill('200mm AutoCannon II')
      await page.locator('#tree [data-id="2889"]').waitFor()
    }, { afterExit: () => rmSync(fixtureRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }) })
  })
})

for (const locale of Object.keys(languages) as Language[]) for (const theme of ['dark', 'light'] as const) {
  it(`real sandboxed Host localization ${locale}/${theme}: reactive labels, opaque share input, overflow and review screenshots`, async () => {
    const { mkdirSync, mkdtempSync, rmSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const fixtureRoot = mkdtempSync(join(tmpdir(), 'newfitlab-localized-host-'))
    const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
    delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_DEV_URL; delete env.FITLAB_MARKET_CONSENT
    env.FITLAB_GUI_DATA_ROOT = fixtureRoot
    await runOwnedElectron(() => _electron.launch({ args: ['.'], env }), async app => {
      const page = await app.firstWindow()
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.waitForURL('**/dist/desktop.html')
      // Art is optional; deterministic offline review never changes/mocks the engine gate.
      await page.route('https://images.evetech.net/**', route => route.abort())
      const state = emptyFitting(fixture.fits[0]!.shipId)
      state.input.modules = [{ rack: 'high', index: 0, typeId: 2889, state: 'online', chargeTypeId: 12608 }]
      state.drones = [{ index: 0, typeId: 2456, count: 1, active: 0 }]
      state.cargo = [{ typeId: 34, count: 2 }]
      const opaque = { name: '设置 {name} $& · フィット', notes: '界面语言 {notes} $1 · заметки', tags: ['参考 {tag}', 'タグ $&'] }
      const code = (await exportV2(opaque, state, '角色 {pilot} $&')).join('\n')
      const portable = await decodeFitCodes([code])
      await page.locator('#import-fit-image').click()
      await page.locator('.share-dialog[open] textarea').fill(code)
      await page.getByRole('button', { name: t('zh-CN', 'share.parse'), exact: true }).click()
      await page.getByRole('button', { name: t('zh-CN', 'share.apply'), exact: true }).click()
      await page.locator('[data-fitted-type-id="2889"]').filter({ hasText: '200mm自动加农炮 II' }).waitFor()
      const initialStorage = await page.evaluate(() => ({ ...localStorage }))
      await page.locator('.utility-navigation a').filter({ hasText: '设置' }).click()
      await page.locator('#settings-language').selectOption(locale)
      await page.locator('#settings-theme').selectOption(theme)
      await page.keyboard.press('Escape')
      const samples = new Map(officialFixture.items.map(item => [item.type.typeId, item]))
      await page.locator('[data-fitted-type-id="2889"]').filter({ hasText: officialName(samples.get(2889)!.type.names, locale)! }).waitFor()
      expect(await page.locator('[data-fitted-type-id="12608"]').textContent()).toContain(officialName(samples.get(12608)!.type.names, locale))
      expect(await page.locator('[data-type-id="2456"]').textContent()).toContain(officialName(samples.get(2456)!.type.names, locale))
      expect(await page.locator('[data-type-id="34"]').textContent()).toContain(officialName(samples.get(34)!.type.names, locale))
      expect(await page.locator('#editor-page h1').textContent()).toBe(opaque.name)
      expect(await page.locator('.ship-caption').textContent()).toContain(officialName(samples.get(587)!.type.names, locale))
      const afterStorage = await page.evaluate(() => ({ ...localStorage }))
      expect({ ...afterStorage, 'fitlab-language': initialStorage['fitlab-language'], 'fitlab.theme': initialStorage['fitlab.theme'] })
        .toEqual({ ...initialStorage, 'fitlab-language': initialStorage['fitlab-language'], 'fitlab.theme': initialStorage['fitlab.theme'] })
      // Re-export verifies all fitting inputs and opaque metadata, not just visible names.
      await page.locator('#export-fit').click()
      await page.locator('.share-dialog[open] [role="status"]').filter({ hasText: t(locale, 'share.exportGenerated') }).waitFor()
      const exported = await page.locator('.share-dialog[open] textarea').inputValue()
      expect(await decodeFitCodes(exported.split('\n'))).toEqual(portable)
      await page.keyboard.press('Escape')
      // Long official German/Russian charge group labels exercise the narrow browser.
      await page.locator('#search').fill('ヘイル')
      await page.locator('#tree [data-id="12608"]').waitFor()
      expect(await page.locator('#tree [data-id="12608"] span').textContent()).toBe(officialName(samples.get(12608)!.type.names, locale))
      const output = 'test-results/host-catalog-localization'
      mkdirSync(output, { recursive: true })
      const overflow = async (selector: string) => page.locator(selector).evaluate(root => {
        const bounds = root.getBoundingClientRect()
        if (bounds.left < 0 || bounds.right > innerWidth || bounds.top < 0 || bounds.bottom > innerHeight) return ['outside viewport']
        // Parent #45 requires zero horizontal overflow on labels and controls.
        return [root, ...root.querySelectorAll<HTMLElement>(
          'summary, button, input, select, textarea, label, [role="button"], [role="menuitem"], .item, .item span, .equipment-browser-name, #count, #info-title, h2, .info-identity small, .info-titlebar, .info-tabs, th, td, p, footer',
        )]
          .filter(element => element.getBoundingClientRect().width > 0)
          .filter(element => element.scrollWidth > element.clientWidth || element.getBoundingClientRect().right > bounds.right || element.getBoundingClientRect().left < bounds.left)
          .map(element => element.id || element.className || element.tagName)
      })
      expect(await overflow('.catalog-browser')).toEqual([])
      await page.screenshot({ path: join(output, `${locale}-${theme}-browser.png`) })
      await page.locator('#ship').click({ button: 'right' })
      await page.locator('.ship-menu button:not(:disabled)').click()
      await page.locator('#info-window h2').filter({ hasText: officialName(samples.get(587)!.type.names, locale)! }).waitFor()
      await page.locator('.info-tabs button').nth(2).click()
      await page.locator('[data-attribute-id="37"]').waitFor()
      expect(await page.locator('[data-attribute-id="37"] td').nth(0).textContent()).toBe(officialName(samples.get(587)!.attributeInfo['37']!.displayName, locale))
      expect(await page.locator('[data-attribute-id="37"] td').nth(2).textContent()).toBe(officialName(samples.get(587)!.attributeInfo['37']!.unit!.displayName, locale))
      expect(await overflow('#info-window')).toEqual([])
      await page.screenshot({ path: join(output, `${locale}-${theme}-item-info.png`) })
      // The imported synthetic fit is deliberately window-only. A normal quit
      // must ask before discarding it, even after all localization assertions.
      const process = app.process()
      await app.evaluate(({ app }) => { app.quit() })
      const consent = page.locator('#draft-transition-dialog[open]')
      await consent.waitFor()
      expect(await consent.locator('[data-draft-choice="cancel"]').textContent()).toBe(t(locale, 'draftGuard.cancel'))
      await consent.locator('[data-draft-choice="discard"]').click()
      await app.close()
      expect(process.exitCode).toBe(0)
    }, { afterExit: () => rmSync(fixtureRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }) })
  })
}
