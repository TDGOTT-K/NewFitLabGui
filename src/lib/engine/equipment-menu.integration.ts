import { _electron, expect as ui } from '@playwright/test'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { cleanupActiveOwnedElectron, runOwnedElectron, type TeardownRecord } from '../../../tests/helpers/owned-electron'
import type { FitEvalRequest } from './host-contract'
import lock from '../../../tools/host-artifact-lock.json'
import { t } from '../i18n/keyed/messages'

afterEach(cleanupActiveOwnedElectron)

// Actual production main/preload/IPC/Host, using the existing quiet fixture.
// This proves edit/persistence causality, not native visibility or focus parity.
it('real Host equipment menu cancels without calculation or persistence; install alone commits one undoable edit', async () => {
  const output = resolve('output'); await mkdir(output, { recursive: true })
  const directory = await mkdtemp(join(output, 'equipment-menu-native-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_DEV_URL; delete env.FITLAB_MARKET_CONSENT
  env.FITLAB_GUI_DATA_ROOT = join(directory, 'synthetic-profile')
  const records: TeardownRecord[] = [], actual: Record<string, unknown> = { fixedHost: lock, directory, quiet: true, records }
  const libraryPath = join(env.FITLAB_GUI_DATA_ROOT, 'newfitlab-gui/personal-fits.v1.json')
  const disk = async () => readFile(libraryPath, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  try {
    await runOwnedElectron(() => _electron.launch({ args: [resolve('tests/fixtures/quiet-desktop.cjs')], env }), async app => {
      const page = await app.firstWindow(), errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.route('https://images.evetech.net/**', route => route.abort())
      await page.waitForURL(/\/dist\/index\.html(?:#.*)?$/, { waitUntil: 'domcontentloaded' })
      expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isVisible())).toBe(false)
      await page.locator('#new-personal-fit').click()
      await page.getByRole('textbox', { name: t('zh-CN', 'personal.search') }).fill('Rifter')
      await page.locator('[data-ship-id="587"]').click()
      await ui(page.locator('#engine-status')).toHaveText(t('zh-CN', 'fit.available'))
      await page.locator('#search').fill('200mm AutoCannon II')
      const item = page.locator('#tree [data-id="2889"]')
      await ui(item).toBeVisible()
      const exchanges = () => app.evaluate(() => (globalThis as unknown as {
        pilotExchanges: Array<{ request: FitEvalRequest; response: unknown }>
      }).pilotExchanges)
      const before = { exchanges: await exchanges(), disk: await disk(), storage: await page.evaluate(() => ({ ...localStorage })) }
      for (const action of ['escape', 'wheel', 'outside']) {
        await item.press('Shift+F10'); await ui(page.getByRole('menu')).toBeVisible()
        if (action === 'escape') await page.keyboard.press('Escape')
        else if (action === 'wheel') await page.locator('#search').dispatchEvent('wheel', { deltaY: 10 })
        else await page.locator('#search').click()
        await ui(page.getByRole('menu')).not.toBeVisible()
      }
      // Covers the computation debounce: closing a menu must not merely delay an edit.
      await page.waitForTimeout(250)
      expect(await exchanges()).toEqual(before.exchanges)
      expect(await disk()).toBe(before.disk)
      expect(await page.evaluate(() => ({ ...localStorage }))).toEqual(before.storage)
      await ui(page.locator('#undo')).toBeDisabled()
      actual.menuBefore = before; actual.menuCancelledWithoutSideEffects = true
      await item.click({ button: 'right' })
      await page.getByRole('menuitem', { name: '安装装备', exact: true }).click()
      await ui.poll(async () => (await exchanges()).at(-1)?.request.modules.map(module => module.typeId)).toEqual([2889])
      await ui(page.locator('#engine-status')).toHaveText(t('zh-CN', 'fit.available'))
      await ui(page.locator('#undo')).toBeEnabled()
      // The fitting remains an unsaved draft until explicit Save, not a library write.
      expect(await disk()).toBe(before.disk)
      actual.installed = (await exchanges()).at(-1)
      await page.locator('#undo').click()
      await ui.poll(async () => (await exchanges()).at(-1)?.request.modules).toEqual([])
      await ui(page.locator('#undo')).toBeDisabled()
      await ui(page.locator('#redo')).toBeEnabled()
      await page.locator('#redo').click()
      await ui.poll(async () => (await exchanges()).at(-1)?.request.modules.map(module => module.typeId)).toEqual([2889])
      await ui(page.locator('#engine-status')).toHaveText(t('zh-CN', 'fit.available'))
      await page.locator('#save-fit').click()
      await ui(page.locator('#save')).toHaveText(t('zh-CN', 'personal.saved'))
      const saved = JSON.parse((await disk())!)
      expect(saved.fits).toHaveLength(1)
      expect(saved.fits[0].request.modules.map((module: { typeId: number }) => module.typeId)).toEqual([2889])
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
    console.info('Retained equipment menu actual Host causality:', directory)
  }
}, 60000)
