import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

type Action = { kind: string; selector: string; value?: string; target?: string; hold?: boolean }
type State = { name: string; hash: string; selector: string; readySelector: string; readyText: string;
  requiresCalculation: boolean; actions: Action[]; localStorage?: Record<string, string> }
type Inventory = Record<string, string>
const driverModule = '../../tools/populated-reference-capture.mjs'
const driver = await import(driverModule) as {
  SCENARIOS: string[]
  selectScenario(document: unknown, name: string, theme: string): State
  inventory(repo: string): Inventory
  verifyInventory(repo: string, before: Inventory): void
  outputPath(directory: string, name: string, theme: string): string
  exclusiveImage(path: string, bytes: Buffer): void
  executeState(page: unknown, state: State, theme: string): Promise<unknown>
  ownOrigin(url: string, origin: string): boolean
  requireCaptureAvailability(identity: unknown, state: State): void
  capture(options: Record<string, unknown>): Promise<{ destination: string; region: { implemented: boolean; selector: string; oldCapture: { deferredReason: string } } }>
}
const repo = resolve('.')
const parent = process.platform === 'win32' ? 'D:/AO-Scratch-NewFitLabGui' : join(repo, 'output')
mkdirSync(parent, { recursive: true })
const state: State = { name: 'library-populated', hash: '#library', selector: '#library-page',
  readySelector: '#library-list', readyText: 'synthetic fixture title', requiresCalculation: false, actions: [] }
const fixture = (value: State = state) => ({ populatedReference: { version: 1, scenarios: [value] } })

describe('additive populated reference infrastructure (issue319)', () => {
  for (const name of ['fixture_selection_and_retained_exact_input', 'public_metadata_projection_and_builtin_skills',
    'required_metadata_is_explicitly_unavailable_not_legacy_or_synthetic_success',
    'loadout_catalog_requires_pinned_bytes_and_matching_consumer',
    'presentation_ack_revision_order_and_input_ownership', 'fresh_state_no_reuse_and_no_persistent_mutation',
    'synthetic_character_validation_and_no_external_sources', 'explicit_http_routes_queries_and_rejected_operations',
    'no_egress_or_old_dynamic_imports_and_no_delete_implementation']) it(`synthetic Python control: ${name}`, () => {
    const result = spawnSync('python', ['-I', '-B', 'tools/test_populated_reference.py', `FixtureHarness.test_${name}`], { cwd: repo,
      encoding: 'utf8', windowsHide: true })
    expect(result.error).toBeUndefined()
    expect(result.status, result.stdout + result.stderr).toBe(0)
    expect(result.stderr).toContain('Ran 1 test')
    expect(result.stderr).toContain('OK')
  })

  it('requires explicit finite name/theme and one populated state, never substituting an empty baseline', () => {
    expect(() => driver.selectScenario({}, state.name, 'dark')).toThrow(/populatedReference/)
    expect(() => driver.selectScenario(fixture(), 'header-library', 'dark')).toThrow(/finite/)
    expect(() => driver.selectScenario(fixture(), state.name, 'auto')).toThrow(/finite/)
    expect(() => driver.selectScenario(fixture(), 'settings', 'dark')).toThrow(/Exactly one/)
    expect(() => driver.selectScenario({ populatedReference: { version: 1, scenarios: [state, state] } }, state.name, 'dark')).toThrow(/Exactly one/)
    const selected = driver.selectScenario(fixture(), state.name, 'light')
    expect(selected).toEqual(state)
    selected.actions.push({ kind: 'click', selector: '#menu' })
    expect(state.actions).toEqual([])
    expect(driver.SCENARIOS.filter(name => name.startsWith('item-'))).toHaveLength(12)
  })

  it('rejects missing state/selector ownership, script/style actions, nonfixture storage and false numeric declarations', () => {
    for (const value of [
      { ...state, selector: 'body' }, { ...state, hash: '#sandbox' }, { ...state, readyText: '' },
      { ...state, actions: [{ kind: 'evaluate', selector: '#library-page' }] },
      { ...state, localStorage: { 'fitlab-working-draft': '{}' } },
      { ...state, actions: [{ kind: 'drag', selector: '#slots', target: 'body' }] },
      { ...state, actions: [{ kind: 'press', selector: '#menu', value: 'F12' }] },
    ]) expect(() => driver.selectScenario(fixture(value), value.name, 'dark')).toThrow()
    const numeric = { ...state, name: 'fitting-numeric-inspector', selector: '.inspector' }
    expect(() => driver.selectScenario(fixture(numeric), numeric.name, 'dark')).toThrow(/Genuine calculation/)
  })

  it('writes only new finite names exclusively, preserving existing bytes including a late collision', () => {
    const directory = mkdtempSync(join(parent, 'capture-no-overwrite-'))
    const path = driver.outputPath(directory, state.name, 'dark')
    const original = Buffer.from('isolated test bytes; not a screenshot/reference')
    driver.exclusiveImage(path, original)
    expect(() => driver.outputPath(directory, state.name, 'dark')).toThrow(/existing/)
    expect(() => driver.exclusiveImage(path, Buffer.from('not permitted'))).toThrow(/EEXIST/)
    expect(readFileSync(path)).toEqual(original)
    expect(() => driver.outputPath(directory, '../header-library', 'dark')).toThrow(/finite/)
    expect(() => driver.outputPath(directory, state.name, '../light')).toThrow(/finite/)
  })

  it('protects every real frozen reference and the complete18-region declaration without rewriting them', () => {
    const before = driver.inventory(repo)
    // inventory() individually requires all protected16; future owner-approved additions are allowed.
    expect(Object.keys(before).filter(name => name.endsWith('.png')).length).toBeGreaterThanOrEqual(16)
    expect(before['tests/visual/regions.ts']).toMatch(/^[a-f0-9]{64}$/)
    driver.verifyInventory(repo, before)
    // Exercise failure on an isolated fake inventory, not by altering a real protected file.
    expect(() => driver.verifyInventory(repo, { ...before, 'tests/visual/regions.ts': 'not-the-original' })).toThrow(/changed/)
    expect(driver.inventory(repo)).toEqual(before)
  })

  it('runs explicit actions in order, asserts actual content/theme, and rejects ambiguous state without a screenshot', async () => {
    const calls: string[] = []
    const target = (selector: string) => ({
      count: async () => 1,
      waitFor: async () => { calls.push(`visible:${selector}`) },
      filter: ({ hasText }: { hasText: string }) => ({ waitFor: async () => { calls.push(`content:${hasText}`) } }),
      click: async (options?: { button: string }) => { calls.push(`click:${selector}:${options?.button ?? 'left'}`) },
      fill: async (value: string) => { calls.push(`fill:${selector}:${value}`) },
      press: async (value: string) => { calls.push(`press:${selector}:${value}`) },
      hover: async () => { calls.push(`hover:${selector}`) },
      dragTo: async () => { calls.push(`drag:${selector}`) },
    })
    const page = { addInitScript: vi.fn(async () => { calls.push('init') }),
      goto: async (route: string) => { calls.push(`goto:${route}`) }, locator: target,
      evaluate: vi.fn().mockResolvedValueOnce(undefined).mockResolvedValueOnce(true) }
    const actions: Action[] = [
      { kind: 'click', selector: '.library-row' }, { kind: 'contextmenu', selector: '#slots' },
      { kind: 'fill', selector: '#search', value: 'fixture' }, { kind: 'press', selector: '#search', value: 'Enter' },
      { kind: 'hover', selector: '#tree' }, { kind: 'drag', selector: '#tree', target: '#slots' },
    ]
    await driver.executeState(page, { ...state, actions }, 'light')
    expect(calls.filter(value => !value.startsWith('visible:'))).toEqual([
      'init', 'goto:/#library', 'click:#theme:left', 'click:.library-row:left', 'click:#slots:right',
      'fill:#search:fixture', 'press:#search:Enter', 'hover:#tree', 'drag:#tree', `content:${state.readyText}`,
    ])
    const ambiguous = { ...page, locator: () => ({ waitFor: async () => {}, count: async () => 2 }) }
    await expect(driver.executeState(ambiguous, state, 'dark')).rejects.toThrow(/exactly one/)
  })

  it('waits for delayed navigation rows and action-created dialogs before counting or acting', async () => {
    const calls: string[] = []
    const releases: Array<() => void> = []
    const entered: Array<() => void> = []
    const waiting = [0, 1].map(index => new Promise<void>(resolve => { entered[index] = resolve }))
    const mounted = [false, false]
    const pending = [0, 1].map(index => new Promise<void>(resolve => { releases[index] = resolve }))
    const page = {
      addInitScript: async () => {}, goto: async () => {},
      evaluate: vi.fn().mockResolvedValueOnce(undefined).mockResolvedValueOnce(false),
      locator: (selector: string) => {
        const index = ['.library-row', '#flow-dialog'].indexOf(selector)
        return {
          waitFor: async (options: unknown) => {
            expect(options).toEqual({ state: 'visible' })
            if (index >= 0) {
              calls.push(`wait:${selector}`)
              entered[index]!()
              await pending[index]
              mounted[index] = true
            }
          },
          count: async () => {
            calls.push(`count:${selector}`)
            return index < 0 || mounted[index] ? 1 : 0
          },
          click: async () => { calls.push(`click:${selector}`) },
          filter: () => ({ waitFor: async () => {} }),
        }
      },
    }
    const running = driver.executeState(page, { ...state, actions: [
      { kind: 'click', selector: '.library-row' }, { kind: 'click', selector: '#flow-dialog' },
    ] }, 'dark')
    await waiting[0]
    expect(calls).toEqual(['wait:.library-row'])
    releases[0]!()
    await waiting[1]
    expect(calls).toEqual(['wait:.library-row', 'count:.library-row', 'click:.library-row', 'wait:#flow-dialog'])
    releases[1]!()
    await running
    expect(calls).toEqual(['wait:.library-row', 'count:.library-row', 'click:.library-row', 'wait:#flow-dialog',
      'count:#flow-dialog', 'click:#flow-dialog', 'count:#library-list', 'count:#library-page'])
  })

  for (const failure of ['missing', 'hidden', 'ambiguous']) it(`retains locator ${failure} failure without counting or acting`, async () => {
    const error = new Error(`locator ${failure}`)
    const count = vi.fn(async () => 1), click = vi.fn(async () => {})
    const page = { addInitScript: async () => {}, goto: async () => {}, locator: () => ({
      waitFor: async () => { throw error }, count, click,
    }) }
    await expect(driver.executeState(page, { ...state, actions: [{ kind: 'click', selector: '.library-row' }] }, 'dark')).rejects.toBe(error)
    expect(count).not.toHaveBeenCalled()
    expect(click).not.toHaveBeenCalled()
  })

  it('does not replace successful content or requested-theme assertions with locator readiness', async () => {
    const error = new Error('fixture content absent')
    let missingContent = true
    const element = { count: async () => 1, waitFor: async () => {},
      filter: () => ({ waitFor: async () => { if (missingContent) throw error } }) }
    const page = { addInitScript: async () => {}, goto: async () => {}, locator: vi.fn((selector: string) => { void selector; return element }),
      evaluate: vi.fn().mockResolvedValueOnce(undefined).mockResolvedValueOnce(true) }
    await expect(driver.executeState(page, state, 'dark')).rejects.toBe(error)
    expect(page.evaluate).not.toHaveBeenCalled()
    missingContent = false
    await expect(driver.executeState(page, state, 'dark')).rejects.toThrow(/requested theme/)
    expect(page.locator.mock.calls.every(([selector]) => selector === state.readySelector)).toBe(true)
  })

  it('leaves the legacy capture sweep/server and existing package command unchanged', () => {
    const pkg = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
    expect(pkg.scripts['capture-reference']).toBe('playwright test --project=old --update-snapshots')
    const source = readFileSync(join(repo, 'tools/populated-reference-capture.mjs'), 'utf8')
    expect(source).not.toContain('toHaveScreenshot(')
    expect(source).not.toContain('--update-snapshots')
    for (const operation of ['unlinkSync(', 'rmSync(', 'rmdirSync(']) expect(source).not.toContain(operation)
    const original = readFileSync(join(repo, 'tools/reference-server.py'), 'utf8')
    expect(original).toContain("os.environ.update(FITLAB_CALCULATOR='legacy'")
    expect(original).toContain("self.reply({'error': '参考环境不连接计算引擎，也不修改存档'}, 503)")
  })

  it('admits only the exact owned origin; external artwork/network is a missing prerequisite, not replaced', () => {
    const origin = 'http://127.0.0.1:5328'
    expect(driver.ownOrigin(origin + '/app.js', origin)).toBe(true)
    for (const url of ['http://127.0.0.1:5210/api/catalog', 'http://localhost:5328/', 'https://images.evetech.net/types/587/icon',
      'https://esi.evetech.net/', 'http://127.0.0.1:5329/', 'http://user@127.0.0.1:5328/']) {
      expect(driver.ownOrigin(url, origin)).toBe(false)
    }
  })

  it('requires legacy capabilities for fitting ammo and state menus, not for the static library', () => {
    const reason = 'No verified immutable old catalog_item result bundle is provisioned'
    const identity = { metadata: { loadoutCatalog: { available: true }, typeCapabilities: { available: false, reason } } }
    expect(() => driver.requireCaptureAvailability(identity, state)).not.toThrow()
    for (const name of ['fitting-ammo-menu', 'fitting-state-menu']) {
      const menu = { ...state, name }
      expect(() => driver.requireCaptureAvailability(identity, menu)).toThrow(reason)
      expect(() => driver.requireCaptureAvailability({ metadata: { loadoutCatalog: { available: true } } }, menu))
        .toThrow('Verified legacy catalog_item capabilities unavailable')
      expect(() => driver.requireCaptureAvailability({ metadata: {
        loadoutCatalog: { available: true }, typeCapabilities: { available: 'true' },
      } }, menu)).toThrow('Verified legacy catalog_item capabilities unavailable')
    }
  })

  it('owns a fresh context/server for each capture and verifies catalog and calculation availability before launch', async () => {
    // Entire repo/PNG set below is isolated synthetic control data, never frozen UI evidence.
    const synthetic = mkdtempSync(join(parent, 'capture-orchestration-'))
    mkdirSync(join(synthetic, 'reference', 'old-ui'), { recursive: true })
    mkdirSync(join(synthetic, 'tests', 'visual'), { recursive: true })
    mkdirSync(join(synthetic, 'output'))
    for (const name of Object.keys(driver.inventory(repo)).filter(name => name.endsWith('.png'))) {
      writeFileSync(join(synthetic, name), 'synthetic inventory control only', { flag: 'wx' })
    }
    writeFileSync(join(synthetic, 'tests', 'visual', 'regions.ts'), 'synthetic declaration control only', { flag: 'wx' })
    const numeric = { ...state, name: 'fitting-numeric-inspector', requiresCalculation: true, selector: '.inspector' }
    const document = { populatedReference: { version: 1, scenarios: [state, numeric] } }
    const bytes = Buffer.from(JSON.stringify(document))
    writeFileSync(join(synthetic, 'reference', 'fixture.json'), bytes, { flag: 'wx' })
    const fixtureSha256 = createHash('sha256').update(bytes).digest('hex')
    const stop = vi.fn(async () => {}), contexts: unknown[] = [], roots: unknown[] = []
    const loadoutCatalog = join(synthetic, 'output', 'unit-catalog.json')
    const serverFactory = vi.fn((options: { runDirectory: string; loadoutCatalog?: string }) => {
      roots.push(options.runDirectory)
      return { ready: Promise.resolve({ url: 'http://127.0.0.1:5328', fixtureSha256,
        calculation: { available: false, reason: 'No admitted transport' },
        metadata: { loadoutCatalog: options.loadoutCatalog === loadoutCatalog
          ? { available: true } : { available: false, reason: 'No admitted catalog' } } }), stop }
    })
    const element = {
      count: async () => 1, waitFor: async () => {},
      filter: () => ({ waitFor: async () => {} }),
      evaluate: async () => {}, screenshot: async () => Buffer.from('synthetic screenshot API control only'),
    }
    const browser = { close: vi.fn(async () => {}), newContext: vi.fn(async (options: unknown) => {
      contexts.push(options)
      return { route: vi.fn(async () => {}), newPage: async () => ({ addInitScript: async () => {},
        goto: async () => {}, on: vi.fn(), locator: () => element,
        evaluate: vi.fn().mockResolvedValueOnce(undefined).mockResolvedValueOnce(false) }) }
    }) }
    const chromium = { launch: vi.fn(async () => browser) }
    const options = { repo: synthetic, oldRoot: 'unused-synthetic', outputRoot: join(synthetic, 'output'),
      name: state.name, theme: 'dark', chromium, serverFactory }
    await expect(driver.capture({ ...options, name: numeric.name })).rejects.toThrow(/No admitted transport/)
    await expect(driver.capture(options)).rejects.toThrow(/No admitted catalog/)
    expect(chromium.launch).not.toHaveBeenCalled()
    expect(stop).toHaveBeenCalledTimes(2)
    const first = await driver.capture({ ...options, loadoutCatalog })
    const second = await driver.capture({ ...options, loadoutCatalog })
    expect(first.destination).not.toBe(second.destination)
    expect(first.region.implemented).toBe(false)
    expect(first.region.selector).toBe(state.selector)
    expect(first.region.oldCapture.deferredReason).toContain('explicit populated capture driver')
    expect(new Set(roots).size).toBe(4)
    expect(contexts).toEqual([0, 1].map(() => ({ baseURL: 'http://127.0.0.1:5328', viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1, locale: 'zh-CN', colorScheme: 'dark', serviceWorkers: 'block' })))
    expect(browser.close).toHaveBeenCalledTimes(2)
    expect(stop).toHaveBeenCalledTimes(4)
    expect(readFileSync(first.destination, 'utf8')).toBe('synthetic screenshot API control only')
    writeFileSync(join(synthetic, 'reference', 'old-ui', `populated-${state.name}-dark.png`), 'frozen synthetic sentinel', { flag: 'wx' })
    await expect(driver.capture({ ...options, loadoutCatalog })).rejects.toThrow(/existing frozen reference/)
    expect(stop).toHaveBeenCalledTimes(4)
    expect(serverFactory).toHaveBeenCalledTimes(4)
  })

  it('can preserve a genuine pointer-held drag state without forced DOM changes or a synthetic drop', async () => {
    const mouse = { move: vi.fn(async () => {}), down: vi.fn(async () => {}), up: vi.fn(async () => {}) }
    const target = { count: async () => 1, waitFor: async () => {},
      filter: () => ({ waitFor: async () => {} }), boundingBox: async () => ({ x: 10, y: 20, width: 40, height: 60 }) }
    const page = { addInitScript: async () => {}, goto: async () => {}, locator: () => target, mouse,
      evaluate: vi.fn().mockResolvedValueOnce(undefined).mockResolvedValueOnce(false) }
    await driver.executeState(page, { ...state, actions: [{ kind: 'drag', selector: '#tree', target: '#slots', hold: true }] }, 'dark')
    expect(mouse.down).toHaveBeenCalledOnce()
    expect(mouse.move.mock.calls).toHaveLength(2)
    expect(mouse.up).not.toHaveBeenCalled()
  })
})
