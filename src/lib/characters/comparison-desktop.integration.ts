import { createRequire } from 'node:module'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect as ui, type ElectronApplication, type Page } from '@playwright/test'
import { afterEach, expect, it } from 'vitest'
import fixture from '../../../reference/fixture.json'
import lock from '../../../tools/host-artifact-lock.json'
import { fixtureElectron } from '../../../tests/helpers/fixture-electron'
import { cleanupActiveOwnedElectron, runOwnedElectron, type TeardownRecord } from '../../../tests/helpers/owned-electron'
import { decodeSkillAdjustment, type SkillAdjustmentRequest } from '../engine/skill-adjustment'
import { t } from '../i18n/keyed/messages'
import type { PersonalFit, PersonalLibrary } from '../library/personal.svelte'
import { CHARACTER_KEY, type CharacterStorage, type GuiCharacter } from './model'

const { PersonalFitLibrary } = createRequire(import.meta.url)('../../../desktop/personal-fits.cjs') as {
  PersonalFitLibrary: new (userData: string) => { save(fit: PersonalFit): Promise<PersonalLibrary> }
}
const alpha: GuiCharacter = {
  id: 'synthetic-alpha', name: 'Synthetic Alpha', folder: 'fixture-folder',
  profile: { defaultLevel: 0, levels: { 3300: 3 } },
}
const roman = ['I', 'II', 'III', 'IV'] as const
const row = (page: Page, id: string) => page.locator(`.character-person[data-id="${id}"]`)
const status = (page: Page) => page.locator('#character-status')
const raw = (page: Page) => page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)
const roster = async (page: Page): Promise<CharacterStorage> => JSON.parse((await raw(page))!)
const openCharacters = (page: Page) => page.locator('a[href="#characters"]').first().click()

type Exchange = { params: SkillAdjustmentRequest; response: unknown; writesBeforeDelivery: number }
type Observation = typeof globalThis & { comparisonExchanges: Exchange[]; comparisonWrites: string[] }

async function observeCreation(app: ElectronApplication, page: Page) {
  await page.evaluate(key => {
    const original = Storage.prototype.setItem
    const writes = (globalThis as Observation).comparisonWrites = [] as string[]
    Storage.prototype.setItem = function (name, value) {
      original.call(this, name, value)
      if (this === localStorage && name === key) writes.push(value)
    }
  }, CHARACTER_KEY)
  await app.evaluate(({ BrowserWindow }, source) => {
    const { createRequire } = process.getBuiltinModule('module')
    const { HostTransport } = createRequire(source)(source), original = HostTransport.prototype.request
    const exchanges: Exchange[] = (globalThis as Observation).comparisonExchanges = []
    HostTransport.prototype.request = async function (method: string, params: SkillAdjustmentRequest) {
      const response = await original.call(this, method, params)
      if (method === 'skills.adjustPrerequisites') {
        // Check the real renderer's accepted writes while this real receipt is
        // still in main. No shared clock or artificial Host payload is needed.
        const writesBeforeDelivery: number = await BrowserWindow.getAllWindows()[0]!.webContents
          .executeJavaScript('globalThis.comparisonWrites.length')
        exchanges.push({ params: structuredClone(params), response: structuredClone(response), writesBeforeDelivery })
      }
      return response
    }
  }, resolve('desktop/host-transport.cjs'))
}

async function confirm(page: Page) {
  await page.locator('#character-add').click()
  await page.getByRole('menuitem', { name: t('en', 'characters.comparisonCreate'), exact: true }).click()
  const prompt = page.locator('.character-action-dialog[open]')
  await ui(prompt).toContainText(t('en', 'characters.comparisonPrompt'))
  await prompt.getByRole('button', { name: t('en', 'characters.comparisonConfirm'), exact: true }).click()
}

async function assertCreation(app: ElectronApplication, page: Page, seed: CharacterStorage, count: number) {
  const exchanges = await app.evaluate(() => (globalThis as Observation).comparisonExchanges)
  const revisions = await page.evaluate(() =>
    (globalThis as Observation).comparisonWrites.map(value => JSON.parse(value) as CharacterStorage))
  // At capacity there may be a fourth preflight receipt, but it must not save.
  expect(exchanges.length).toBeGreaterThanOrEqual(count === 2 ? 3 : 4)
  expect(exchanges.length).toBeLessThanOrEqual(4)
  expect(revisions).toHaveLength(count)
  const roots = exchanges[0]!.params.typeIds
  expect(roots).toHaveLength(511)
  expect(new Set(roots).size).toBe(roots.length)
  const saved = await roster(page)
  const appended = saved.characters.slice(seed.characters.length)
  expect(appended).toHaveLength(count)
  expect(new Set(saved.characters.map(person => person.id)).size).toBe(seed.characters.length + count)
  for (const [index, exchange] of exchanges.entries()) {
    expect(exchange.params).toEqual({
      schemaVersion: 'skill-prerequisites-v1', dataBuild: lock.dataBuild, dataSourceSha256: lock.dataSourceSha256,
      typeIds: roots, profile: { defaultLevel: index + 1, levels: {} },
    })
    const receipt = decodeSkillAdjustment(exchange.response, exchange.params, lock.engineVersion)
    expect(receipt).toMatchObject({ complete: true, unavailable: [] })
    expect(exchange.writesBeforeDelivery).toBeLessThanOrEqual(index)
    if (index >= count) continue
    const person = appended[index]!
    expect(person).toEqual({
      id: expect.stringMatching(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i),
      name: t('en', 'characters.comparisonName', { level: roman[index]! }),
      folder: alpha.folder, profile: receipt.profile,
    })
    expect(revisions[index]).toEqual({
      folders: seed.folders, characters: [...seed.characters, ...appended.slice(0, index + 1)],
    })
    await ui(row(page, person.id)).toHaveAttribute('aria-pressed', 'false')
  }
  expect(saved).toEqual(revisions[count - 1])
  await ui(row(page, alpha.id)).toHaveAttribute('aria-pressed', 'true')
  return appended
}

afterEach(cleanupActiveOwnedElectron)
it.each([
  { name: 'saves four receipt-matched profiles, reloads them and edits only one', existing: 1, count: 4 },
  { name: 'retains the first two saves when the 500-row limit rejects the third', existing: 498, count: 2 },
])('native I–IV comparison creation $name', async ({ existing, count }) => {
  const dataRoot = await mkdtemp(join(process.env.FITLAB_LOCAL_TEMP ?? tmpdir(), 'newfitlab-comparison-'))
  const userData = join(dataRoot, 'newfitlab-gui')
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_DEV_URL; delete env.FITLAB_MARKET_CONSENT
  env.FITLAB_GUI_DATA_ROOT = dataRoot
  const launch = () => fixtureElectron.launch({ args: ['.'], env })
  const records: TeardownRecord[] = []
  const owned = { onRecord: (record: TeardownRecord) => records.push(record) }
  const seed: CharacterStorage = {
    folders: [{ id: alpha.folder, name: 'Fixture folder', open: true },
      { id: 'filler', name: 'Synthetic capacity rows', open: false }],
    characters: [alpha, ...Array.from({ length: existing - 1 }, (_, index) => ({
      id: `synthetic-${index}`, name: `Synthetic filler ${index}`, folder: 'filler',
      profile: { defaultLevel: 0, levels: {} },
    }))],
  }
  const fit: PersonalFit = {
    id: 'personal-12345678-1234-1234-1234-123456789abc', name: 'Original synthetic fit',
    characterId: alpha.id, characterName: alpha.name, notes: '', tags: [],
    request: { schemaVersion: 'fit-eval-v1', hullTypeId: fixture.fits[0]!.shipId,
      modules: [], drones: [], implants: [], boosters: [], cargo: [], skills: structuredClone(alpha.profile) },
  }
  const library = await new PersonalFitLibrary(userData).save(fit)
  expect(library).toEqual({ version: 1, fits: [fit], selectedId: fit.id })
  const snapshotPath = join(userData, 'personal-fits.v1.json')
  const originalFit = await readFile(snapshotPath, 'utf8')
  async function assertFit(page: Page) {
    expect(await page.evaluate(() => window.fitlabPersonalFits!.list())).toEqual({ ok: true, library })
    expect(await readFile(snapshotPath, 'utf8')).toBe(originalFit)
  }
  async function desktop(app: ElectronApplication) {
    const page = await app.firstWindow()
    await page.route('https://images.evetech.net/**', route => route.abort())
    await page.waitForURL(/\/dist\/desktop\.html(?:#.*)?$/)
    return page
  }

  const { savedRaw, appended } = await runOwnedElectron(launch, async app => {
    const page = await desktop(app)
    await page.evaluate(({ key, seed }) => {
      localStorage.setItem('fitlab-language', 'en')
      localStorage.setItem(key, JSON.stringify(seed))
    }, { key: CHARACTER_KEY, seed })
    await page.reload()
    await openCharacters(page)
    await row(page, alpha.id).click()
    await ui(row(page, alpha.id)).toHaveAttribute('aria-pressed', 'true')
    expect(await roster(page)).toEqual(seed)
    await observeCreation(app, page)
    await confirm(page)
    await ui(status(page)).toHaveText(count === 4 ? t('en', 'characters.comparisonCreated')
      : t('en', 'characters.comparisonWriteFailed', { count }))
    const appended = await assertCreation(app, page, seed, count)
    await assertFit(page)
    return { savedRaw: await raw(page), appended }
  }, owned)

  if (count === 4) {
    await runOwnedElectron(launch, async app => {
      const page = await desktop(app)
      await openCharacters(page)
      expect(await raw(page)).toBe(savedRaw)
      for (const person of appended) {
        await ui(row(page, person.id)).toContainText(person.name)
      }
      const first = appended[0]!
      await row(page, first.id).click({ button: 'right' })
      await page.getByRole('menuitem', { name: t('en', 'characters.edit'), exact: true }).click()
      await page.locator('#skill-search').fill('3300')
      const level = (first.profile.levels[3300] ?? first.profile.defaultLevel) === 5 ? 4 : 5
      await page.locator('[data-skill-type-id="3300"] .skill-level-box').nth(level - 1).click()
      await ui(status(page)).toHaveText(t('en', 'characters.manualNotice'))
      expect(await raw(page)).toBe(savedRaw)
      await page.locator('#character-save').click()
      await ui(status(page)).toHaveText(t('en', 'characters.saved'))
      await ui(row(page, first.id)).toHaveAttribute('aria-pressed', 'true')
      const edited = { ...first, profile: { ...first.profile, levels: { ...first.profile.levels, 3300: level } } }
      expect(await roster(page)).toEqual({
        folders: seed.folders, characters: [...seed.characters, edited, ...appended.slice(1)],
      })
      await assertFit(page)
    }, owned)
    expect(records[0]!.pid).not.toBe(records[1]!.pid)
  }
  expect(records).toHaveLength(count === 4 ? 2 : 1)
  for (const record of records) expect(record).toMatchObject({
    bodyFailed: false, forced: false, exitObserved: true, exitCode: 0, cleanupErrors: [],
  })
})
