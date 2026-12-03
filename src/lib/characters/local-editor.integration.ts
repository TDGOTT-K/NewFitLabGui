import { expect as browserExpect, type ElectronApplication, type Page } from '@playwright/test'
import { fixtureElectron as _electron } from '../../../tests/helpers/fixture-electron'
import { afterEach, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { CHARACTER_KEY } from './model'
import skillOrder from './skill-order.fixture.json'
import { t } from '../i18n/keyed/messages'
import { cleanupActiveOwnedElectron, runOwnedElectron, type TeardownRecord } from '../../../tests/helpers/owned-electron'
import { createPersonalFit } from '../../../tests/helpers/create-personal-fit'
import { decodeCatalogPage, unwrapHost } from '../engine/host-contract'
import { decodeSkillPoints, decodeTypeDescription } from '../engine/catalog-decode'
import { assertContract } from '../engine/schema'
import type { SkillPointRequest } from '../engine/catalog-contract'
import { decodeSkillAdjustment, type SkillAdjustmentRequest } from '../engine/skill-adjustment'
import lock from '../../../tools/host-artifact-lock.json'

type PointExchange = { params: SkillPointRequest; response: unknown }
type AdjustmentExchange = { params: SkillAdjustmentRequest; response: unknown }
type DescriptionRequest = { schemaVersion: 'type-description-v1'; typeId: number }
type NativeObservation = {
  points: PointExchange[]
  adjustments: AdjustmentExchange[]
  descriptions: { params: DescriptionRequest; response: unknown }[]
  unloadVetoes: number
}
async function observe(app: ElectronApplication) {
  await app.evaluate(({ BrowserWindow }, source) => {
    const { createRequire } = process.getBuiltinModule('module')
    const { HostTransport } = createRequire(source)(source), original = HostTransport.prototype.request
    const observation: NativeObservation = { points: [], adjustments: [], descriptions: [], unloadVetoes: 0 }
    ;(globalThis as unknown as { localSkillObservation: NativeObservation }).localSkillObservation = observation
    HostTransport.prototype.request = async function (method: string, params: SkillPointRequest | SkillAdjustmentRequest | DescriptionRequest) {
      const captured = structuredClone(params), response = await original.call(this, method, params)
      // Observe real responses unchanged; never replace a successful Host result.
      if (method === 'skills.projectPoints') observation.points.push({ params: captured as SkillPointRequest, response: structuredClone(response) })
      if (method === 'skills.adjustPrerequisites') observation.adjustments.push({ params: captured as SkillAdjustmentRequest, response: structuredClone(response) })
      if (method === 'catalog.description') observation.descriptions.push({ params: captured as DescriptionRequest, response: structuredClone(response) })
      return response
    }
    BrowserWindow.getAllWindows()[0]!.webContents.on('will-prevent-unload', () => { observation.unloadVetoes++ })
  }, resolve('desktop/host-transport.cjs'))
}
const observation = (app: ElectronApplication) => app.evaluate(() =>
  (globalThis as unknown as { localSkillObservation: NativeObservation }).localSkillObservation)

afterEach(cleanupActiveOwnedElectron)
it('real native local skill editing preserves exact comparison snapshots through undo and main restart', async () => {
  mkdirSync('output', { recursive: true })
  const evidence = mkdtempSync(resolve('output/local-skills-native-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_DEV_URL; delete env.FITLAB_MARKET_CONSENT
  const dataRoot = join(evidence, 'synthetic-profile')
  env.FITLAB_GUI_DATA_ROOT = dataRoot
  const records: TeardownRecord[] = [], replies: unknown[] = [], nativeDialogs: string[] = []
  let actualObservation: NativeObservation | undefined
  let saved: any, person: any, characterRaw: string | null = null, failure: unknown
  const launch = () => _electron.launch({ args: ['.'], env })
  async function readback(page: Page) {
    const library = await page.evaluate(() => window.fitlabPersonalFits!.list())
    expect(library.ok).toBe(true); if (!library.ok) throw new Error(library.code)
    expect(library.library.fits).toHaveLength(1)
    const request = library.library.fits[0]!.request
    expect(request.skills).toEqual({ defaultLevel: 0, levels: { 3300: 3 } })
    const result = await page.evaluate(request => window.fitlabEngine!.evaluateFit(request), request)
    replies.push({ request, reply: result })
    expect(result.ok).toBe(true); if (!result.ok) throw new Error(String(result.error.code))
    // Pinned Host actual output, not a UI formula or SP projection.
    expect((result.result as any).items['high:0']['51']).toBe(3525)
    await browserExpect(page.locator('[data-stat="cpu.used"]')).toHaveAttribute('data-value', String((result.result as any).stats['cpu.used']))
    return library.library
  }
  try {
    await runOwnedElectron(launch, async (app, root) => {
      const page = await app.firstWindow()
      // Electron owns renderer beforeunload vetoes. Claim the notification so
      // Playwright cannot auto-dismiss a native dialog that Chromium never shows.
      // Do not send CDP accept/dismiss or bypass the actual main-process veto.
      page.on('dialog', dialog => { nativeDialogs.push(dialog.type()) })
      await page.waitForURL(/\/dist\/desktop\.html(?:#.*)?$/)
      await observe(app)
      await page.route('https://images.evetech.net/**', route => route.abort())
      await page.getByRole('link', { name: t('zh-CN', 'header.settings'), exact: true }).click()
      await page.locator('#settings-language').selectOption('en'); await page.keyboard.press('Escape')
      await page.locator('a[href="#characters"]').first().click()
      await browserExpect(page.locator('#character-skills .source-note')).toHaveCount(0)
      await browserExpect(page.locator('#character-detail > .source-note')).toHaveText(t('en', 'characters.manualNotice'))
      // Real reviewed Host, not the metadata replay used by browser tests. Sorting
      // stays Chinese-canonical even while labels are displayed in English.
      await page.locator('#skills-learned').uncheck()
      await browserExpect(page.locator('[data-skill-type-id]')).toHaveCount(511)
      expect(await page.locator('[data-skill-group="255"] [data-skill-type-id]').evaluateAll(rows =>
        rows.map(row => Number(row.getAttribute('data-skill-type-id'))))).toEqual(skillOrder.gunneryOrder)
      await page.locator('#skills-learned').check()
      await page.locator('#character-add').click()
      await page.getByRole('menuitem', { name: t('en', 'characters.newCustom'), exact: true }).click()
      await page.getByRole('textbox', { name: t('en', 'characters.name'), exact: true }).fill('Synthetic local level3')
      await page.getByRole('button', { name: t('en', 'characters.create'), exact: true }).click()
      const mode = page.locator('#skill-adjust-prerequisites')
      const receipt = page.locator('#skill-adjustment')
      await browserExpect(mode).not.toBeChecked()
      const beforeEditing = await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
      await mode.check()
      await page.locator('#skill-search').fill('3302')
      await page.locator('[data-skill-type-id="3302"] .skill-level-box').first().click()
      await browserExpect(receipt).toBeVisible()
      actualObservation = await observation(app)
      const edit = actualObservation.adjustments[0]!
      expect(edit.params).toMatchObject({ dataBuild: lock.dataBuild, dataSourceSha256: lock.dataSourceSha256,
        typeIds: [3302], profile: { defaultLevel: 0, levels: { 3302: 1 } } })
      expect(decodeSkillAdjustment(edit.response, edit.params, lock.engineVersion)).toMatchObject({
        profile: { defaultLevel: 0, levels: { 3300: 1, 3302: 1 } },
        raisedSkills: [{ typeId: 3300, fromLevel: 0, toLevel: 1, wasExplicit: false }],
      })
      await page.locator('#skill-search').fill('3300')
      await browserExpect(page.locator('[data-skill-type-id="3300"] .skill-level-box').first()).toHaveAttribute('aria-pressed', 'true')
      await page.locator('#skill-presets').getByRole('button', { name: t('en', 'characters.preset', { level: 'I' }), exact: true }).click()
      await browserExpect.poll(async () => {
        actualObservation = await observation(app)
        return actualObservation.adjustments.length
      }).toBe(2)
      const preset = actualObservation.adjustments[1]!
      expect(preset.params.profile).toEqual({ defaultLevel: 1, levels: {} })
      expect(preset.params.typeIds).toEqual(expect.arrayContaining([3300, 3302, 11084]))
      const adjusted = decodeSkillAdjustment(preset.response, preset.params, lock.engineVersion)
      expect(adjusted.profile.levels[3302]).toBe(5)
      await page.locator('#skill-search').fill('3302')
      await browserExpect(page.locator('[data-skill-type-id="3302"] .skill-level-box').nth(4)).toHaveAttribute('aria-pressed', 'true')
      await browserExpect(receipt.locator('summary')).toHaveText(t('en', 'characters.prerequisiteReceipt', {
        raised: adjusted.raisedSkills.length, unavailable: adjusted.unavailable.length,
      }))
      expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBe(beforeEditing)
      await mode.uncheck()
      await page.getByRole('button', { name: t('en', 'characters.clear'), exact: true }).click()
      await browserExpect(receipt).toHaveCount(0)
      await page.locator('#skill-search').fill('Gunnery')
      const skillRow = page.locator('[data-skill-type-id="3300"].character-skill')
      const beforeInspection = await skillRow.locator('.skill-level-box').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-pressed')))
      const gunneryDescription = async () => (await observation(app)).descriptions.find(({ params }) => params.typeId === 3300)
      await skillRow.locator('.character-skill-info').hover()
      const tooltip = page.getByRole('tooltip')
      await browserExpect(tooltip).toHaveAttribute('data-level', 'name')
      // Earlier editor gestures can hover other skills. Gunnery's description
      // must come from its own Host exchange, which hover may reuse from cache.
      await browserExpect.poll(async () => Boolean(await gunneryDescription())).toBe(true)
      const descriptionExchange = (await gunneryDescription())!
      expect(descriptionExchange.params).toEqual({ schemaVersion: 'type-description-v1', typeId: 3300 })
      const officialDescription = decodeTypeDescription(descriptionExchange.response)
      expect(officialDescription).toMatchObject({ typeId: 3300, engineVersion: lock.engineVersion,
        dataBuild: lock.dataBuild, dataSourceSha256: lock.dataSourceSha256 })
      replies.push({ request: descriptionExchange.params, reply: descriptionExchange.response })
      const text = officialDescription.description?.en
      if (text !== undefined) await browserExpect(tooltip.locator('[data-description-state]')).toHaveText(text)
      else await browserExpect(tooltip).toContainText(t('en', 'characters.skillInspectorUnavailable'))
      await browserExpect(tooltip).toContainText(t('en', 'characters.skillInspectorNote'))
      await page.screenshot({ path: join(evidence, 'skill-inspector-native-name.png') })
      await skillRow.locator('.skill-level-box').nth(2).focus()
      await browserExpect(tooltip).toHaveAttribute('data-level', '3')
      await browserExpect(skillRow.locator('.skill-level-box').nth(2)).toHaveAttribute('aria-describedby', 'character-skill-inspector')
      expect(await skillRow.locator('.skill-level-box').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-pressed')))).toEqual(beforeInspection)
      expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBeNull()
      await page.screenshot({ path: join(evidence, 'skill-inspector-native-level.png') })
      await page.keyboard.press('Escape'); await browserExpect(tooltip).toHaveCount(0)
      await page.locator('[data-skill-type-id="3300"] .skill-level-box').nth(2).click()
      await browserExpect(page.locator('#character-status')).toHaveText(t('en', 'characters.manualNotice'))
      // The adopted contract intentionally replaces the old always-unavailable
      // expectation with selected-level minima, never account SP or a subtotal.
      const catalogReply = await page.evaluate(() => window.fitlabEngine!.searchCatalog({ categoryId: 16,
        publishedOnly: true, offset: 0, limit: 1 }))
      const catalog = decodeCatalogPage(unwrapHost(catalogReply))
      expect(catalog.total).toBeGreaterThan(0)
      replies.push({ request: { categoryId: 16, publishedOnly: true, offset: 0, limit: 1 }, reply: catalogReply })
      const selectedProjection = async () => {
        actualObservation = await observation(app)
        return actualObservation.points.find(({ params }) => params.skills.length === catalog.total &&
          params.skills.some(row => row.typeId === 3300 && row.level === 3))
      }
      await browserExpect.poll(async () => Boolean(await selectedProjection())).toBe(true)
      const projection = (await selectedProjection())!
      replies.push({ request: projection.params, reply: projection.response })
      assertContract('skill-points-v1', 'request', projection.params)
      expect(projection.params.skills.filter(row => row.typeId === 3300)).toEqual([{ typeId: 3300, level: 3 }])
      expect(projection.params.skills.filter(row => row.typeId !== 3300).every(row => row.level === 0)).toBe(true)
      const minimum = decodeSkillPoints(projection.response)
      expect(minimum).toMatchObject({ engineVersion: lock.engineVersion, dataBuild: lock.dataBuild,
        dataSourceSha256: lock.dataSourceSha256, skillPointSemantics: 'minimumAtRequestedLevels', complete: true })
      expect(minimum.minimumTotal).not.toBeNull()
      expect(minimum.skills.map(({ typeId, level }) => ({ typeId, level }))).toEqual(projection.params.skills)
      expect(minimum.skills.every(row => row.minimumSkillPoints !== null && row.unavailableReason === null)).toBe(true)
      await browserExpect(page.locator('#character-skill-points > span')).toHaveText(t('en', 'catalog.minimumSkillPoints'))
      await browserExpect(page.locator('#character-skill-points')).toHaveAttribute('title', t('en', 'catalog.minimumPointsNote'))
      await browserExpect(page.locator('#character-skill-points strong')).toHaveText(new Intl.NumberFormat('en').format(minimum.minimumTotal!))
      // A dirty renderer must still veto a normal native close. Await that actual
      // event, then explicitly Save; neither the listener nor teardown grants consent.
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close())
      await browserExpect.poll(async () => {
        actualObservation = await observation(app)
        return actualObservation.unloadVetoes
      }).toBe(1)
      expect(root.exited).toBe(false)
      expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isVisible())).toBe(true)
      await browserExpect(page.locator('#character-status')).toHaveText(t('en', 'characters.manualNotice'))
      await page.locator('#character-save').click()
      await browserExpect(page.locator('#character-status')).toHaveText(t('en', 'characters.saved'))
      characterRaw = await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
      person = JSON.parse(characterRaw!).characters[0]
      expect(person.profile).toEqual({ defaultLevel: 0, levels: { 3300: 3 } })
      await skillRow.locator('.skill-level-box').nth(2).focus()
      await browserExpect(skillRow.locator('.skill-level-box').nth(2)).toHaveAttribute('aria-disabled', 'true')
      await browserExpect(tooltip).toHaveAttribute('data-level', '3')
      expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBe(characterRaw)
      await page.keyboard.press('Escape')
      await page.locator('a[href="#library"]').first().click()
      await createPersonalFit(page)
      await page.locator('#pilot').click(); await page.locator(`[data-pilot-id="${person.id}"]`).click()
      await browserExpect(page.locator('#pilot')).toHaveAttribute('title', person.name)
      await page.locator('#undo').click(); await browserExpect(page.locator('#pilot')).not.toHaveAttribute('title', person.name)
      await page.locator('#redo').click(); await browserExpect(page.locator('#pilot')).toHaveAttribute('title', person.name)
      await page.locator('#search').fill('200mm AutoCannon II')
      await page.locator('#tree [data-id="2889"]').dblclick()
      await browserExpect(page.locator('[data-fitted-type-id="2889"]')).toBeVisible()
      await page.locator('#save-fit').click()
      await browserExpect(page.locator('#save')).toHaveText(t('en', 'personal.saved'))
      saved = await readback(page)
      expect(saved.fits[0]).toMatchObject({ characterId: person.id, characterName: person.name })
      actualObservation = await observation(app)
      expect(actualObservation.adjustments).toHaveLength(2)
      expect(nativeDialogs.every(type => type === 'beforeunload')).toBe(true)
    }, { onRecord: record => records.push(record) })
    await runOwnedElectron(launch, async app => {
      const page = await app.firstWindow(); await page.waitForURL(/\/dist\/desktop\.html(?:#.*)?$/)
      await browserExpect(page.locator('#pilot')).toHaveAttribute('title', person.name)
      expect(await readback(page)).toEqual(saved)
      expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBe(characterRaw)
      await browserExpect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isFocused())).toBe(true)
      const prefs = await app.evaluate(({ BrowserWindow }) => {
        // Electron exposes this runtime introspection method but omits it from its public TS declaration.
        const contents = BrowserWindow.getAllWindows()[0]!.webContents as unknown as { getLastWebPreferences(): Record<string, unknown> }
        return contents.getLastWebPreferences()
      })
      expect(prefs).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false })
      expect(await page.evaluate(() => typeof (globalThis as any).require)).toBe('undefined')
      expect(JSON.parse(readFileSync(join(dataRoot, 'newfitlab-gui/personal-fits.v1.json'), 'utf8'))).toEqual(saved)
    }, { onRecord: record => records.push(record) })
    expect(records).toHaveLength(2)
    expect(records[0]!.pid).not.toBe(records[1]!.pid)
    for (const record of records) expect(record).toMatchObject({ bodyFailed: false, forced: false, exitObserved: true, exitCode: 0, cleanupErrors: [] })
  } catch (error) { failure = error; throw error }
  finally {
    writeFileSync(join(evidence, 'actual.json'), JSON.stringify({ fixedHost: JSON.parse(readFileSync('tools/host-artifact-lock.json', 'utf8')),
      syntheticOnly: true, characterRaw, saved, replies, records, actualObservation, nativeDialogs,
      error: failure instanceof Error ? failure.stack : null }, null, 2), { flag: 'wx' })
    console.log('Retained native local-skill originals:', evidence)
  }
})
