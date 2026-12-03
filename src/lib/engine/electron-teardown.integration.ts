import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fixtureElectron as _electron } from '../../../tests/helpers/fixture-electron'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanupActiveOwnedElectron, runOwnedElectron, type TeardownRecord } from '../../../tests/helpers/owned-electron'

function deadline<T>(work: Promise<T>, milliseconds: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  return Promise.race([work, new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('Owned teardown did not settle within regression deadline')), milliseconds)
  })]).finally(() => clearTimeout(timer))
}
async function launch() {
  const directory = mkdtempSync(join(tmpdir(), 'newfitlab-owned-teardown-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE
  env.GUI_TEARDOWN_FIXTURE_ROOT = directory
  console.info('[synthetic fixture launch]', JSON.stringify({ directory }))
  // runOwnedElectron owns setup/capture too, before its body can launch a control.
  return _electron.launch({ args: [resolve('tests/fixtures/owned-electron.cjs')], env })
}
afterEach(cleanupActiveOwnedElectron)

describe('bounded teardown of an owned synthetic Electron app', () => {
  it('keeps normal product close separate: body succeeds, root exits0, no force', async () => {
    const records: TeardownRecord[] = []
    await expect(runOwnedElectron(launch, async app => {
      expect(await (await app.firstWindow()).title()).toBe('GUI owned teardown fixture')
      return 42
    }, { onRecord: record => records.push(record) })).resolves.toBe(42)
    expect(records[0]).toMatchObject({ bodyFailed: false, forced: false, exitObserved: true, exitCode: 0 })
  })
  it('preserves a renderer beforeunload veto, then cleans a failed main-veto fixture without touching its control', async () => {
    const expected = new Error('synthetic assertion failure before finally')
    const records: TeardownRecord[] = []
    // Control is already protected when the second launch/capture starts. If
    // setup fails, unwinding the outer owner cannot skip control cleanup.
    await runOwnedElectron(launch, async (control, controlRoot) => {
      await expect(deadline(runOwnedElectron(launch, async (app, failedRoot) => {
        const page = await app.firstWindow()
        // Electron owns native beforeunload cancellation. Claim dialog ownership
        // so Playwright does not auto-accept a Chromium dialog Electron never shows.
        // Do not accept/dismiss a nonexistent native dialog through CDP.
        page.on('dialog', () => {})
        await page.evaluate(() => {
          document.body.dataset.dirty = 'true'
          window.onbeforeunload = () => {
            document.body.dataset.unloadVetoed = 'true'
            return false
          }
        })
        await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close())
        await page.waitForFunction(() => document.body.dataset.unloadVetoed === 'true')
        expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isVisible())).toBe(true)
        expect(failedRoot.exited).toBe(false)
        // Separately exercise a main-process quit veto; do not label it renderer dirty.
        await page.evaluate(() => { window.onbeforeunload = null })
        await app.evaluate(({ app }) => { app.on('before-quit', event => event.preventDefault()); app.quit() })
        expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isVisible())).toBe(true)
        expect(failedRoot.exited).toBe(false) // Veto is not bypassed by assertions.
        throw expected
      }, { closeTimeoutMs: 250, exitTimeoutMs: 1000, onRecord: record => records.push(record) }), 4000)).rejects.toBe(expected)
      expect(records).toHaveLength(1)
      expect(records[0]).toMatchObject({ bodyFailed: true, forced: true, exitObserved: true, cleanupErrors: [] })
      expect(controlRoot.exited).toBe(false)
      expect(await (await control.firstWindow()).title()).toBe('GUI owned teardown fixture')
    })
  })
  it('retains an actual page-wait timeout and still observes owned main exit', async () => {
    const records: TeardownRecord[] = []
    await expect(runOwnedElectron(launch, async app => {
      const page = await app.firstWindow()
      await page.locator('#synthetic-never-present').waitFor({ timeout: 50 })
    }, { onRecord: record => records.push(record) })).rejects.toThrow('Timeout 50ms exceeded')
    expect(records[0]).toMatchObject({ bodyFailed: true, forced: false, exitObserved: true, exitCode: 0 })
  })
})
