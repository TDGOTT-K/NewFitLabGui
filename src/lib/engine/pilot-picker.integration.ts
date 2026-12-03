import { expect as ui } from '@playwright/test'
import { fixtureElectron as _electron } from '../../../tests/helpers/fixture-electron'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { cleanupActiveOwnedElectron, runOwnedElectron, type TeardownRecord } from '../../../tests/helpers/owned-electron'
import { CHARACTER_KEY, type GuiCharacter } from '../characters/model'
import type { FitEvalRequest } from './host-contract'
import lock from '../../../tools/host-artifact-lock.json'
import { t } from '../i18n/keyed/messages'
import { createPersonalFit } from '../../../tests/helpers/create-personal-fit'

afterEach(cleanupActiveOwnedElectron)

// Real production main/preload/IPC/fixed Host. Quiet is not a visible/focus test.
it('real Host pilot picker cancellation does not calculate or save; explicit choice copies one undoable snapshot', async () => {
  const output = resolve('output'); await mkdir(output, { recursive: true })
  const directory = await mkdtemp(join(output, 'pilot-picker-native-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_DEV_URL; delete env.FITLAB_MARKET_CONSENT
  env.FITLAB_GUI_DATA_ROOT = join(directory, 'synthetic-profile')
  const records: TeardownRecord[] = [], actual: Record<string, unknown> = { directory, fixedHost: lock, quiet: true, records }
  const person: GuiCharacter = { id: 'synthetic-picker-pilot', name: 'Synthetic picker pilot', folder: '',
    profile: { defaultLevel: 5, levels: { 3300: 0, 3311: 3 } } }
  const counted: GuiCharacter = { ...person, id: 'synthetic-counted', name: 'Synthetic counted pilot',
    profile: { defaultLevel: 0, levels: { 3300: 3, 3311: 4, 3320: 0 } } }
  const zero: GuiCharacter = { ...person, id: 'synthetic-zero', name: 'Synthetic zero pilot',
    profile: { defaultLevel: 0, levels: { 3300: 0 } } }
  const file = join(env.FITLAB_GUI_DATA_ROOT, 'newfitlab-gui/personal-fits.v1.json')
  const disk = async () => readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  try {
    await runOwnedElectron(() => _electron.launch({ args: [resolve('tests/fixtures/quiet-desktop.cjs')], env }), async app => {
      const page = await app.firstWindow(), errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.route('https://images.evetech.net/**', route => route.abort())
      await page.waitForURL(/\/dist\/desktop\.html(?:#.*)?$/, { waitUntil: 'domcontentloaded' })
      expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isVisible())).toBe(false)
      await page.evaluate(({ key, person }) => localStorage.setItem(key, JSON.stringify({
        characters: [person, { ...person, id: 'grouped', name: 'Grouped fixture', folder: 'crew' }],
        folders: [{ id: 'empty', name: 'Empty Bay' }, { id: 'crew', name: 'Crew' }],
      })), { key: CHARACTER_KEY, person })
      await createPersonalFit(page)
      await ui(page.locator('#engine-status')).toHaveText(t('zh-CN', 'fit.available'))
      const exchanges = () => app.evaluate(() => (globalThis as unknown as {
        pilotExchanges: Array<{ request: FitEvalRequest; response: unknown }>
      }).pilotExchanges)
      const before = { exchanges: await exchanges(), disk: await disk(), storage: await page.evaluate(() => ({ ...localStorage })) }
      const picker = page.locator('#pilot-dialog'), trigger = page.locator('#pilot')
      for (const action of ['escape', 'toggle', 'outside', 'keyboard-outside']) {
        await trigger.click(); await ui(picker).toBeVisible()
        expect(await picker.evaluate(element => element.matches(':modal'))).toBe(false)
        if (action === 'escape') {
          const empty = picker.locator('details').filter({ has: page.locator('summary', { hasText: 'Empty Bay' }) })
          const hint = empty.locator('.pilot-empty'), globalEmpty = picker.locator('.pilot-tree > .pilot-empty')
          await ui(hint).toHaveText(t('zh-CN', 'pilotSelection.folderEmpty'))
          await ui(hint).toBeVisible()
          await ui(globalEmpty).toHaveCount(0)
          await ui(picker.locator('.pilot-root > [data-pilot-id="synthetic-picker-pilot"]')).toHaveCount(1)
          await ui(picker.locator('details [data-pilot-id="grouped"]')).toHaveCount(1)
          await picker.locator('input').fill('Empty Bay')
          await ui(picker.locator('details')).toHaveCount(1)
          await ui(hint).toBeVisible()
          await ui(globalEmpty).toHaveCount(0)
          await picker.locator('input').fill('No fixture matches')
          await ui(picker.locator('details')).toHaveCount(0)
          await ui(globalEmpty).toHaveText(t('zh-CN', 'pilotSelection.empty'))
          actual.emptyFolderPresentation = 'local hint / matching folder / genuine no-match; no selection'
        }
        await picker.locator('input').fill('Synthetic')
        if (action === 'escape') await page.keyboard.press('Escape')
        else if (action === 'toggle') await trigger.click()
        else if (action === 'outside') await page.locator('#fit-notes-text').click()
        else {
          await page.keyboard.press('Shift+Tab')
          expect(await picker.evaluate(el => el.contains(document.activeElement))).toBe(false)
          await page.keyboard.press('Escape')
          await ui(trigger).toBeFocused()
        }
        await ui(picker).not.toBeVisible()
      }
      await page.waitForTimeout(250) // Include the computation debounce, not only immediate state.
      expect(await exchanges()).toEqual(before.exchanges)
      expect(await disk()).toBe(before.disk)
      expect(await page.evaluate(() => ({ ...localStorage }))).toEqual(before.storage)
      await ui(page.locator('#undo')).toBeDisabled()
      actual.before = before; actual.cancelledWithoutSideEffects = true
      await trigger.click()
      const selectedRow = picker.locator(`[data-pilot-id="${person.id}"]`)
      await ui(selectedRow.locator('.pilot-person-copy > small').first()).toHaveText(t('zh-CN', 'characters.customUnknown'))
      await selectedRow.click()
      await ui(picker).not.toBeVisible()
      await ui.poll(async () => (await exchanges()).at(-1)?.request.skills).toEqual(person.profile)
      await ui(page.locator('#engine-status')).toHaveText(t('zh-CN', 'fit.available'))
      actual.selected = (await exchanges()).at(-1)
      expect(await disk()).toBe(before.disk)
      await page.locator('#undo').click()
      await ui.poll(async () => (await exchanges()).at(-1)?.request.skills).toEqual({ defaultLevel: 0, levels: {} })
      await ui(page.locator('#undo')).toBeDisabled()
      await page.locator('#redo').click()
      await ui.poll(async () => (await exchanges()).at(-1)?.request.skills).toEqual(person.profile)
      await ui(page.locator('#engine-status')).toHaveText(t('zh-CN', 'fit.available'))
      await page.locator('#save-fit').click()
      await ui(page.locator('#save')).toHaveText(t('zh-CN', 'personal.saved'))
      const saved = JSON.parse((await disk())!)
      expect(saved.fits).toHaveLength(1)
      expect(saved.fits[0]).toMatchObject({ characterId: person.id, characterName: person.name, request: { skills: person.profile } })
      const changed = { ...person, name: 'Changed roster', profile: { defaultLevel: 0, levels: {} } }
      const updatedRoster = JSON.stringify({ characters: [changed, counted, zero], folders: [] })
      await page.evaluate(({ key, raw }) => localStorage.setItem(key, raw), { key: CHARACTER_KEY, raw: updatedRoster })
      const beforeReopen = await exchanges()
      await trigger.click()
      // The old picker retains its search. Reveal the renamed roster row explicitly.
      await ui(picker.locator('input')).toHaveValue('Synthetic')
      await picker.locator('input').fill('')
      await ui(selectedRow).toHaveAttribute('aria-pressed', 'false')
      for (const [id, count] of [[changed.id, 0], [counted.id, 2], [zero.id, 0]] as const) {
        const row = picker.locator(`[data-pilot-id="${id}"]`)
        await ui(row.locator('.pilot-person-copy > small').first()).toHaveText(t('zh-CN', 'characters.customSummary', { count }))
        await ui(row.locator('.pilot-person-sp')).toHaveText(t('zh-CN', 'characters.groupPoints', { points: '—' }))
      }
      await ui(picker.locator('[data-pilot-id="all5"] .pilot-person-copy > small').first()).toHaveText(t('zh-CN', 'characters.builtinUnknown'))
      await ui(picker.locator('[data-pilot-id="none"] .pilot-person-copy > small').first()).toHaveText(t('zh-CN', 'characters.builtinSummary', { count: 0 }))
      await page.keyboard.press('Escape')
      expect(await exchanges()).toEqual(beforeReopen)
      expect(JSON.parse((await disk())!)).toEqual(saved)
      expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBe(updatedRoster)
      await ui(trigger).toHaveAttribute('title', person.name)
      expect(errors).toEqual([])
      actual.exchanges = await exchanges(); actual.saved = saved; actual.errors = errors
    }, { onRecord: record => { records.push(record) } })
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({ forced: false, exitObserved: true, exitCode: 0, cleanupErrors: [] })
    actual.error = null
  } catch (error) { actual.error = String(error); throw error }
  finally {
    await cleanupActiveOwnedElectron()
    await writeFile(join(directory, 'actual.json'), JSON.stringify(actual, null, 2), { flag: 'wx' })
    console.info('Retained pilot picker actual Host causality:', directory)
  }
}, 60000)
