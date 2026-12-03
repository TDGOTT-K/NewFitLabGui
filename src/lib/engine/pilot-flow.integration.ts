import { expect as browserExpect, type ElectronApplication, type Page } from '@playwright/test'
import { fixtureElectron as _electron } from '../../../tests/helpers/fixture-electron'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import type { FitEvalRequest } from './host-contract'
import { decodeFitResult } from './host-contract'
import type { HostFitResult, SkillProfile } from './types'
import type { LibraryReply } from '../library/personal.svelte'
import { CHARACTER_KEY, type GuiCharacter } from '../characters/model'
import { t } from '../i18n/keyed/messages'
import { createPersonalFit } from '../../../tests/helpers/create-personal-fit'
import { cleanupActiveOwnedElectron, runOwnedElectron } from '../../../tests/helpers/owned-electron'

type Exchange = { request: FitEvalRequest; response: unknown }
type Recorder = { pilotExchanges: Exchange[] }
const person: GuiCharacter = { id: 'synthetic-local-pilot', name: 'Manual {name} $&', folder: '',
  profile: { defaultLevel: 5, levels: { 3300: 0, 3311: 3 } } }
afterEach(cleanupActiveOwnedElectron)

// The test-only entry point observes main's actual requests/replies before startup.
async function received(app: ElectronApplication, page: Page, skills: SkillProfile): Promise<HostFitResult> {
  let exchange: Exchange | undefined
  await browserExpect.poll(async () => {
    exchange = await app.evaluate((_electron, skills) => (globalThis as unknown as Recorder).pilotExchanges.filter(
      entry => JSON.stringify(entry.request.skills) === JSON.stringify(skills)).at(-1), skills)
    return !!exchange
  }).toBe(true)
  const result = decodeFitResult(exchange!.response)
  console.info('[real pilot fit.evaluate]', JSON.stringify({ skills: exchange!.request.skills,
    stats: Object.fromEntries(['cpu.used', 'cpu.total', 'pg.used', 'hp.shield'].map(key => [key, result.stats[key]])) }))
  expect(Object.values(result.stats).some(Number.isFinite)).toBe(true)
  await browserExpect(page.locator('#engine-status')).toHaveText(t('zh-CN', 'fit.available'))
  for (const key of ['cpu.used', 'pg.used', 'hp.shield']) {
    expect(result.stats[key]).toBeDefined()
    await browserExpect(page.locator(`[data-stat="${key}"]`)).toHaveAttribute('data-value', String(result.stats[key]))
  }
  return result
}
async function library(page: Page) {
  const reply: LibraryReply = await page.evaluate(() => window.fitlabPersonalFits!.list())
  if (!reply.ok) throw new Error(reply.code)
  return reply.library
}
async function choose(page: Page, id: string) {
  await page.locator('#pilot').click()
  await page.locator(`[data-pilot-id="${id}"]`).click()
  await browserExpect(page.locator('#pilot-dialog')).not.toBeVisible()
}

it('real pinned Host receives selected local skills; undo, save, restart and roster changes retain the exact manual snapshot', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'newfitlab-pilot-synthetic-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_DEV_URL; delete env.FITLAB_MARKET_CONSENT
  env.FITLAB_GUI_DATA_ROOT = directory
  let saved!: Awaited<ReturnType<typeof library>>
  let passed = false
  const launch = () => _electron.launch({ args: [resolve('tests/fixtures/quiet-desktop.cjs')], env })
  try {
    await runOwnedElectron(launch, async app => {
      const page = await app.firstWindow()
      await page.route('https://images.evetech.net/**', route => route.abort())
      await page.waitForURL(/\/dist\/desktop\.html(?:#.*)?$/, { waitUntil: 'domcontentloaded' })
      expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isVisible())).toBe(false)
      expect(await page.evaluate(() => ({ node: typeof (globalThis as Record<string, unknown>).require,
        process: typeof (globalThis as Record<string, unknown>).process }))).toEqual({ node: 'undefined', process: 'undefined' })
      await page.evaluate(({ key, person }) => localStorage.setItem(key, JSON.stringify({ characters: [person], folders: [] })), { key: CHARACTER_KEY, person })
      await createPersonalFit(page)
      await choose(page, 'none')
      const none = await received(app, page, { defaultLevel: 0, levels: {} })
      await choose(page, 'all5')
      const all5 = await received(app, page, { defaultLevel: 5, levels: {} })
      expect(all5.stats).not.toEqual(none.stats) // Real returned values, no GUI formula.
      await choose(page, person.id)
      const manual = await received(app, page, person.profile)
      await browserExpect(page.locator('#pilot')).toHaveAttribute('title', person.name)
      await page.locator('#undo').click()
      await browserExpect(page.locator('#pilot')).toHaveAttribute('title', '全技能 V · 模拟角色')
      await received(app, page, { defaultLevel: 5, levels: {} })
      await page.locator('#redo').click()
      await browserExpect(page.locator('#pilot')).toHaveAttribute('title', person.name)
      await received(app, page, person.profile)
      await page.locator('#save-fit').click()
      await browserExpect(page.locator('#save')).toHaveText(t('zh-CN', 'personal.saved'))
      saved = await library(page)
      expect(saved.fits).toHaveLength(1)
      expect(saved.fits[0]).toMatchObject({ characterId: person.id, characterName: person.name, request: { skills: person.profile } })
      const reply = await page.evaluate(request => window.fitlabEngine!.evaluateFit({ ...request, includeStatInfo: true }), saved.fits[0]!.request)
      expect(reply).toEqual({ ok: true, result: manual })
      expect(JSON.parse(await readFile(join(directory, 'newfitlab-gui/personal-fits.v1.json'), 'utf8'))).toEqual(saved)
      // The fitting owns a snapshot, not a live link to the independent roster.
      await page.evaluate(({ key, person }) => localStorage.setItem(key, JSON.stringify({ characters: [{ ...person,
        name: 'Changed roster', profile: { defaultLevel: 0, levels: {} } }], folders: [] })), { key: CHARACTER_KEY, person })
    })
    await runOwnedElectron(launch, async app => {
      const page = await app.firstWindow()
      await page.route('https://images.evetech.net/**', route => route.abort())
      await page.waitForURL(/\/dist\/desktop\.html(?:#.*)?$/, { waitUntil: 'domcontentloaded' })
      await browserExpect(page.locator('#pilot')).toHaveAttribute('title', person.name)
      await received(app, page, person.profile)
      expect(await library(page)).toEqual(saved)
      await page.locator('#pilot').click()
      await browserExpect(page.locator(`[data-pilot-id="${person.id}"]`)).toHaveAttribute('aria-pressed', 'false')
      await page.keyboard.press('Escape')
      expect(await library(page)).toEqual(saved)
    })
    passed = true
  } finally {
    // Each owned actual main must have exited before deleting its synthetic profile.
    await cleanupActiveOwnedElectron()
    if (passed) await rm(directory, { recursive: true, force: true })
    else console.info('Failed pilot acceptance fixture retained:', directory)
  }
}, 90000)
