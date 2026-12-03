import { expect as ui, type ElectronApplication, type Page } from '@playwright/test'
import { fixtureElectron as _electron } from '../../../tests/helpers/fixture-electron'
import { afterEach, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { CHARACTER_KEY } from './model'
import { t } from '../i18n/keyed/messages'
import { decodeTypeDescription } from '../engine/catalog-decode'
import { officialName } from '../catalog/localization'
import type { HostNames } from '../catalog/metadata'
import lock from '../../../tools/host-artifact-lock.json'
import { cleanupActiveOwnedElectron, runOwnedElectron, type TeardownRecord } from '../../../tests/helpers/owned-electron'

type Exchange = { method: string; params: unknown; response: unknown }
type Observation = { skillDetailsExchanges: Exchange[] }
async function observe(app: ElectronApplication) {
  await app.evaluate((_electron, source) => {
    const { createRequire } = process.getBuiltinModule('module')
    const { HostTransport } = createRequire(source)(source), original = HostTransport.prototype.request
    ;(globalThis as unknown as Observation).skillDetailsExchanges = []
    HostTransport.prototype.request = async function (method: string, params: unknown) {
      const request = structuredClone(params), response = await original.call(this, method, params)
      // Observe actual replies unchanged. No successful response injection/replay.
      if (method === 'catalog.description') (globalThis as unknown as Observation).skillDetailsExchanges.push({
        method, params: request, response: structuredClone(response),
      })
      return response
    }
  }, resolve('desktop/host-transport.cjs'))
}
const exchanges = (app: ElectronApplication) => app.evaluate(() => (globalThis as unknown as Observation).skillDetailsExchanges)
const saved = (page: Page) => page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)

afterEach(cleanupActiveOwnedElectron)
it('real sandboxed skill-name modal uses reviewed description replies and leaves profile commits explicit', async () => {
  mkdirSync('output', { recursive: true })
  const evidence = mkdtempSync(resolve('output/skill-details-native-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_DEV_URL; delete env.FITLAB_MARKET_CONSENT
  env.FITLAB_GUI_DATA_ROOT = join(evidence, 'synthetic-profile')
  const records: TeardownRecord[] = [], actual: Record<string, unknown> = { lock, records, syntheticProfileOnly: true }
  try {
    await runOwnedElectron(() => _electron.launch({ args: ['.'], env }), async app => {
      const page = await app.firstWindow(), errors: string[] = []
      actual.errors = errors
      page.on('pageerror', error => errors.push(error.message))
      await page.route('https://images.evetech.net/**', route => route.abort())
      await page.waitForURL(/\/dist\/desktop\.html(?:#.*)?$/)
      await observe(app)
      const security = await app.evaluate(({ BrowserWindow }) => {
        const contents = BrowserWindow.getAllWindows()[0]!.webContents as unknown as { getLastWebPreferences(): Record<string, unknown> }
        const prefs = contents.getLastWebPreferences()
        return { sandbox: prefs.sandbox, contextIsolation: prefs.contextIsolation, nodeIntegration: prefs.nodeIntegration }
      })
      expect(security).toEqual({ sandbox: true, contextIsolation: true, nodeIntegration: false })
      expect(await page.evaluate(() => typeof (globalThis as Record<string, unknown>).require)).toBe('undefined')
      actual.security = security
      await page.getByRole('link', { name: t('zh-CN', 'header.settings'), exact: true }).click()
      await page.locator('#settings-language').selectOption('en'); await page.keyboard.press('Escape')
      await page.locator('a[href="#characters"]').first().click()
      await ui(page.locator('#character-detail > .source-note')).toHaveText(t('en', 'characters.manualNotice'))
      await page.locator('#character-add').click()
      await page.getByRole('menuitem', { name: t('en', 'characters.newCustom'), exact: true }).click()
      await page.getByRole('textbox', { name: t('en', 'characters.name'), exact: true }).fill('Synthetic Alpha')
      await page.getByRole('button', { name: t('en', 'characters.create'), exact: true }).click()
      await page.locator('#skill-search').fill('3300')
      await page.locator('[data-skill-type-id="3300"] .skill-level-box').nth(2).click()
      await ui(page.locator('#character-status')).toHaveText(t('en', 'characters.manualNotice'))
      const fitBefore = await page.evaluate(() => window.fitlabPersonalFits!.list())
      const modal = page.locator('#character-skill-details'), origin = page.locator('[data-skill-type-id="3300"] .character-skill-info')
      const context = await origin.textContent()
      expect(context).toBeTruthy()
      // Selecting a level already requests the description for the hover inspector.
      await ui.poll(async () => (await exchanges(app)).length).toBe(1)
      const inspectorReads = (await exchanges(app)).length
      for (const [index, entry] of (['pointer', 'Enter', 'Space'] as const).entries()) {
        if (index === 1) await page.getByRole('button', { name: t('en', 'header.light'), exact: true }).click()
        if (entry === 'pointer') await origin.click()
        else { await origin.focus(); await origin.press(entry) }
        await ui(modal).toBeVisible()
        await ui(modal.locator('#character-skill-details-title')).toHaveText(context!)
        await ui(modal.getByRole('button', { name: t('en', 'characters.closeSkillDetails') })).toBeFocused()
        await ui.poll(async () => (await exchanges(app)).length).toBe(inspectorReads + index + 1)
        const observed = await exchanges(app)
        actual.exchanges = observed
        const exchange = observed[inspectorReads + index]!
        expect(exchange.params).toEqual({ schemaVersion: 'type-description-v1', typeId: 3300 })
        const description = decodeTypeDescription(exchange.response)
        expect(description).toMatchObject({ typeId: 3300, engineVersion: lock.engineVersion, dataBuild: lock.dataBuild,
          dataSourceSha256: lock.dataSourceSha256, source: 'official-sde:types.description', textFormat: 'eve-markup' })
        const text = description.description === null ? undefined : officialName(description.description as HostNames, 'en')
        const state = description.description === null ? 'absent' : text === undefined ? 'unavailable' : 'available'
        await ui(modal).toHaveAttribute('data-state', state)
        if (state === 'available') await ui(modal.locator('[data-description-state]')).toHaveText(text!)
        else await ui(modal).toContainText(t('en', state === 'absent' ? 'characters.skillDetailsAbsent' : 'characters.infoUnavailable'))
        expect(await modal.locator('[data-description-state]').evaluateAll(elements => elements.every(el => el.childElementCount === 0))).toBe(true)
        await ui(modal).toContainText(t('en', 'characters.skillDetailsNote'))
        const bounds = await modal.evaluate(el => ({ width: el.getBoundingClientRect().width,
          padding: getComputedStyle(el).padding, header: getComputedStyle(el.querySelector('.flow-head')!).padding,
          body: getComputedStyle(el.querySelector('.flow-body')!).padding }))
        expect(bounds).toEqual({ width: 410, padding: '0px', header: '12px 18px', body: '16px' })
        if (index === 0) await page.screenshot({ path: join(evidence, 'settings-skill-details-dark.png') })
        if (index === 1) await page.screenshot({ path: join(evidence, 'settings-skill-details-light.png') })
        if (entry === 'pointer') await modal.getByRole('button', { name: t('en', 'characters.closeSkillDetails') }).click()
        else await page.keyboard.press('Escape')
        await ui(modal).not.toBeVisible(); await ui(origin).toBeFocused()
        expect(await saved(page)).toBeNull()
        await ui(page.locator('#character-status')).toHaveText(t('en', 'characters.manualNotice'))
        await ui(page.locator('#character-save')).toBeEnabled()
        expect(await page.locator('.skill-level-box[aria-pressed="true"]').count()).toBe(3)
      }
      actual.exchanges = await exchanges(app)
      // Closing a read must not grant discard consent, even with a dirty profile.
      await page.locator('a[href="#library"]').first().click()
      await page.locator('.character-action-dialog[open]').getByRole('button', { name: t('en', 'workbenchTitle.cancel'), exact: true }).click()
      await ui(page.locator('#character-skills')).toBeVisible()
      expect(await saved(page)).toBeNull()
      await page.locator('#character-save').click()
      await ui(page.locator('#character-status')).toHaveText(t('en', 'characters.saved'))
      const characterRaw = await saved(page)
      expect(JSON.parse(characterRaw!).characters[0].profile).toEqual({ defaultLevel: 0, levels: { 3300: 3 } })
      await origin.click()
      await ui.poll(async () => (await exchanges(app)).length).toBe(inspectorReads + 4)
      await ui(modal).not.toHaveAttribute('data-state', 'loading')
      await page.screenshot({ path: join(evidence, 'settings-skill-details-readonly.png') })
      await page.keyboard.press('Escape')
      await ui(origin).toBeFocused(); await ui(page.locator('.character-edit-footer')).toHaveCount(0)
      expect(await saved(page)).toBe(characterRaw)
      expect(await page.evaluate(() => window.fitlabPersonalFits!.list())).toEqual(fitBefore)
      actual.exchanges = await exchanges(app); actual.characterRaw = characterRaw; actual.errors = errors
      expect(errors).toEqual([])
    }, { onRecord: record => records.push(record) })
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({ bodyFailed: false, forced: false, exitObserved: true, exitCode: 0, cleanupErrors: [] })
  } catch (error) { actual.failure = error instanceof Error ? error.stack : String(error); throw error }
  finally {
    writeFileSync(join(evidence, 'actual.json'), JSON.stringify(actual, null, 2), { flag: 'wx' })
    console.info('Retained skill-details native originals:', evidence)
  }
})
