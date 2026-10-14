import { expect, test, type Page } from '@playwright/test'
import fixture from '../../src/lib/catalog/official-test-fixture.json' with { type: 'json' }
import catalog from '../../src/lib/library/catalog.json' with { type: 'json' }
import { createRequire } from 'node:module'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'

const require = createRequire(import.meta.url)
const { HostTransport } = require('../../desktop/host-transport.cjs')
const { registerHostIpc } = require('../../desktop/host-ipc.cjs')
const transports: InstanceType<typeof HostTransport>[] = []
test.afterEach(() => { transports.splice(0).forEach(transport => transport.dispose()) })

const hull = fixture.items.find(item => item.type.typeId === 587)!
const path = catalog.find(item => item.id === hull.type.typeId)!.path
const branchKey = JSON.stringify(path)

declare global {
  interface Window {
    libraryLookupTest: {
      calls: number
      succeed: boolean
      permanent: boolean
      starts: number
      settled: number
      release?: () => void
    }
  }
}

async function openLibrary(page: Page, theme: 'dark' | 'light', succeed: boolean, permanent = false, fatal = false) {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(),
    stderr: new PassThrough(), exitCode: null, signalCode: null, kill: () => {} })
  let starts = 0, attempts = 0, recover = succeed
  const transport = new HostTransport({ spawnProcess: () => { starts++; return child }, timeoutMs: 30000 })
  transports.push(transport)
  child.stdin.on('data', chunk => {
    const request = JSON.parse(chunk.toString())
    let result: unknown
    let error: { code: number; message: string } | undefined
    if (request.method === 'engine.info') result = { schemaVersion: 'fit-eval-v1', engineVersion: 'library-retry-fixture',
      dataBuild: 3503375, dataSourceSha256: 'library-retry-fixture', unsupported: [],
      categories: [{ categoryId: hull.type.categoryId,
        groups: [{ groupId: hull.type.groupId, name: hull.groupName, published: true }] }] }
    else if (request.method === 'catalog.type') {
      if (request.params.typeId !== hull.type.typeId) error = { code: -32602, message: 'Outside public fixture' }
      else {
        attempts++
        if (fatal) { child.stdout.emit('error', new Error('Injected broken stream')); return }
        if (permanent) result = { type: { typeId: hull.type.typeId } }
        else if (!recover || attempts === 1) error = { code: -32603, message: 'Injected request-level internal error' }
        else result = hull
      }
    } else result = { total: 0, offset: 0, types: [] }
    child.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, ...(error ? { error } : { result }) }) + '\n')
  })
  let invoke!: (event: unknown, operation: string, params: unknown) => Promise<unknown>
  registerHostIpc({ handle: (_channel: string, handler: typeof invoke) => { invoke = handler } }, transport, () => true)
  await page.exposeFunction('libraryHostCall', async (operation: string, params: unknown, succeed: boolean) => {
    recover = succeed
    return { reply: await invoke({}, operation, params), starts }
  })
  await page.clock.install()
  await page.clock.pauseAt(new Date(Date.now() + 1000))
  await page.addInitScript(({ hull, path, theme, succeed, permanent }) => {
    localStorage.setItem('fitlab-language', 'zh-CN')
    localStorage.setItem('fitlab.theme', theme)
    localStorage.setItem('fitlab.examples.library-expanded', JSON.stringify(path.map((_, i) => JSON.stringify(path.slice(0, i + 1)))))
    window.libraryLookupTest = { calls: 0, succeed, permanent, starts: 0, settled: 0 }
    const call = async (operation: string, params = {}) => {
      const bridge = window as unknown as { libraryHostCall: (operation: string, params: unknown, succeed: boolean) => Promise<{ reply: unknown; starts: number }> }
      const result = await bridge.libraryHostCall(operation, params, window.libraryLookupTest.succeed)
      window.libraryLookupTest.starts = result.starts
      return result.reply
    }
    // Actual transport/IPC/adapter with only the child process replaced by a
    // public-fixture stream. Request errors recover on the same child; IO does not.
    Object.assign(window, { fitlabEngine: {
      engineInfo: () => call('engineInfo'),
      searchCatalog: () => call('searchCatalog'),
      catalogCharges: () => call('catalogCharges'),
      catalogType: async ({ typeId }: { typeId: number }) => {
        const state = window.libraryLookupTest
        if (typeId === hull.type.typeId) state.calls++
        const reply = await call('catalogType', { typeId })
        if (typeId === hull.type.typeId) state.settled++
        if (typeId === hull.type.typeId && state.succeed && state.calls > 1 && !state.permanent)
          await new Promise<void>(resolve => { state.release = resolve })
        return reply
      },
      evaluateFit: async () => ({ ok: false, error: { code: 'ENGINE_UNAVAILABLE', message: 'UI fixture only' } }),
    } })
  }, { hull, path, theme, succeed, permanent })
  await page.goto('/#library')
  await expect.poll(() => page.evaluate(() => window.libraryLookupTest.calls)).toBe(1)
  await expect.poll(() => page.evaluate(() => window.libraryLookupTest.settled)).toBe(1)
}

const hullRow = (page: Page) => page.locator(`[data-library-filter="h:${hull.type.typeId}"]`)
const leaf = (page: Page) => page.getByRole('button', { name: '米玛塔尔 1', exact: true })
const calls = (page: Page) => page.evaluate(() => window.libraryLookupTest.calls)

for (const theme of ['dark', 'light'] as const) {
  test(`first catalog.type failure retries and displays the official hull name (${theme})`, async ({ page }) => {
    await openLibrary(page, theme, true)
    const expanded = await page.evaluate(() => localStorage.getItem('fitlab.examples.library-expanded'))
    await expect(hullRow(page).locator('span')).toHaveText('读取目录…')
    await expect(page.locator('.library-fit-identity > small').first()).toContainText('读取目录…')
    await page.clock.fastForward(500)
    await expect.poll(() => calls(page)).toBe(2)
    await expect(hullRow(page).locator('span')).toHaveText('读取目录…')
    await page.evaluate(() => window.libraryLookupTest.release!())
    await expect(hullRow(page).locator('span')).toHaveText(hull.type.names.zh!)
    await expect(page.locator('.library-fit-identity > small').first()).toContainText(hull.type.names.zh!)
    await hullRow(page).click()
    await expect(hullRow(page)).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.library-row')).toHaveCount(1)
    await page.locator('#library-search').fill(hull.type.names.en)
    await expect(page.locator('.library-row')).toHaveCount(1)
    await page.evaluate(async () => {
      const module = '/src/lib/settings/language.svelte.ts'
      const { language } = await import(/* @vite-ignore */ module)
      language.set('en')
    })
    await expect(hullRow(page).locator('span')).toHaveText(hull.type.names.en)
    await page.clock.fastForward(10000)
    expect(await calls(page)).toBe(2)
    expect(await page.evaluate(() => window.libraryLookupTest.starts)).toBe(1)
    expect(await page.evaluate(() => localStorage.getItem('fitlab.examples.library-expanded'))).toBe(expanded)
    await expect(page.locator('details[open]').filter({ has: hullRow(page) }).last()).toHaveAttribute('data-branch', branchKey)
  })
}

test('transient exhaustion stops at three attempts and re-expansion allows bounded recovery', async ({ page }) => {
  await openLibrary(page, 'dark', false)
  await page.clock.fastForward(500)
  await expect.poll(() => calls(page)).toBe(2)
  await expect(hullRow(page).locator('span')).toHaveText('读取目录…')
  await page.clock.fastForward(1000)
  await expect.poll(() => calls(page)).toBe(3)
  await expect(hullRow(page).locator('span')).toHaveText('物品 587 · 名称不可用')
  await page.clock.fastForward(60000)
  expect(await calls(page)).toBe(3)
  await page.evaluate(() => { window.libraryLookupTest.succeed = true })
  await leaf(page).click()
  await expect(hullRow(page)).not.toBeVisible()
  await leaf(page).click()
  await expect.poll(() => calls(page)).toBe(4)
  await expect(hullRow(page).locator('span')).toHaveText('读取目录…')
  await page.evaluate(() => window.libraryLookupTest.release!())
  await expect(hullRow(page).locator('span')).toHaveText(hull.type.names.zh!)
  await page.clock.fastForward(60000)
  expect(await calls(page)).toBe(4)
})

test('invalid catalog data stays unavailable without automatic retry or invented hull names', async ({ page }) => {
  await openLibrary(page, 'light', false, true)
  await expect(hullRow(page).locator('span')).toHaveText('物品 587 · 名称不可用')
  await page.clock.fastForward(60000)
  expect(await calls(page)).toBe(1)
  await expect(page.locator('.library-fit-identity > small').first()).toContainText('名称不可用')
})

test('latched transport IO failure stays unavailable without retrying a retired stream', async ({ page }) => {
  await openLibrary(page, 'dark', false, false, true)
  await expect(hullRow(page).locator('span')).toHaveText('物品 587 · 名称不可用')
  await page.clock.fastForward(60000)
  expect(await calls(page)).toBe(1)
  expect(await page.evaluate(() => window.libraryLookupTest.starts)).toBe(1)
})
