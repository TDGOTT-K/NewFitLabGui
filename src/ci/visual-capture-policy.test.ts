import { describe, expect, it, vi } from 'vitest'
import { REGIONS } from '../../tests/visual/regions'

// Execute the actual parity callbacks with inert page doubles. Never launch a browser,
// load an old page, access storage, or capture/write an image for policy coverage.
const harness = vi.hoisted(() => ({
  cases: new Map<string, (fixtures: { page: unknown }, info: { project: { name: string } }) => Promise<void>>(),
  skipped: new Error('test skipped'),
  reason: '',
  screenshots: vi.fn(),
  delivered: {
    name: 'populated-delivered-policy-control', hash: '#library', selector: '#library-page',
    theme: 'dark' as const, implemented: true,
    oldCapture: { url: '/', selector: '#library-page',
      deferredReason: 'Frozen additive reference; use only the explicit populated capture driver, never the legacy update sweep.' },
  },
}))
// Inert test-owned registry addition only. Real declarations, flags and PNGs stay untouched.
vi.mock('../../tests/visual/regions', async importOriginal => {
  const actual = await importOriginal<typeof import('../../tests/visual/regions')>()
  return { ...actual, REGIONS: [...actual.REGIONS, harness.delivered] }
})
vi.mock('@playwright/test', () => ({
  test: Object.assign(
    (name: string, run: (fixtures: { page: unknown }, info: { project: { name: string } }) => Promise<void>) => harness.cases.set(name, run),
    { skip: (condition: boolean, reason: string) => {
      if (condition) { harness.reason = reason; throw harness.skipped }
    } },
  ),
  expect: (target: { selector: string }) => ({
    toBeVisible: async () => {},
    not: { toHaveText: async () => {}, toContainText: async () => {} },
    toHaveScreenshot: async (name: string, options: unknown) => harness.screenshots(target.selector, name, options),
  }),
}))
import '../../tests/visual/parity.spec'

const sandboxNames = ['sandbox-shell', 'sandbox-shell-light']
const existing = [
  ['header-library', '#library', 'header'],
  ['header-characters', '#characters', 'header'],
  ['header-fitting', '#library', 'header', 'fitting'],
  ['header-light', '#library', 'header', undefined, 'light'],
  ['library-tree', '#library', '#library-nav'],
  ['library-row', '#library', '.library-row'],
  ['library-light', '#library', '#library-page', undefined, 'light'],
  ['fitting-title', '#library', '#editor-page .title', 'fitting'],
  ['equipment-browser', '#library', '.browser', 'fitting', 'dark'],
  ['fitting-slots', '#library', '.fitting', 'fitting'],
  ['fitting-inspector', '#library', '.inspector', 'fitting'],
  ['fitting-status', '#library', 'footer.status', 'fitting'],
  ['characters', '#characters', '#characters-page'],
  ['settings', '#library', '#flow-dialog', 'settings'],
  ['about', '#library', '#flow-dialog', 'about'],
  ['item-info', '#library', '#info-window', 'info'],
] as const

function inertPage() {
  const clicks: string[] = []
  const locator = (selector: string) => ({
    selector,
    first() { return this },
    click: async () => { clicks.push(selector) },
    evaluate: vi.fn(),
  })
  return {
    clicks, route: vi.fn(), addInitScript: vi.fn(), goto: vi.fn(), evaluate: vi.fn(), locator,
    getByRole: (role: string, options: { name: string }) => locator(`${role}:${options.name}`),
  }
}

describe('sandbox old-capture deferral', () => {
  it('preserves standalone metadata for both original pending sandbox regions', () => {
    // Additive populated references have their own explicit deferred capture metadata.
    // Keep the complete original sandbox contract without treating the registry as closed.
    expect(REGIONS.filter(region => sandboxNames.includes(region.name) && region.oldCapture).map(region => region.name)).toEqual(sandboxNames)
    for (const region of REGIONS.filter(region => sandboxNames.includes(region.name))) {
      expect(region.implemented).toBe(false)
      expect(region.oldCapture).toEqual({
        url: '/after-hours/sandbox.html', selector: 'body',
        deferredReason: expect.stringContaining('No operator-provided deterministic paused fixture/baselines'),
      })
      expect(region.oldCapture!.deferredReason).toContain('auto-loads live sandbox.js')
      expect(region.oldCapture!.deferredReason).toContain('#27/#28')
    }
  })

  it('keeps additional regions explicitly out of the legacy capture sweep without freezing their delivery lifecycle', () => {
    const originals: string[] = [...existing.map(([name]) => name), ...sandboxNames]
    for (const region of REGIONS.filter(region => !originals.includes(region.name))) {
      // Capture output starts false (covered in populated-reference.test.ts), but
      // a later parity-delivering PR may legitimately enable the new comparison.
      expect(region.implemented).toBeTypeOf('boolean')
      expect(region.oldCapture?.selector).toBe(region.selector)
      expect(region.oldCapture?.deferredReason).toContain('explicit populated capture driver')
    }
  })

  it('allows delivered additive parity while its actual old callback still skips before any page access', async () => {
    const delivered = REGIONS.find(region => region.name === harness.delivered.name)!
    expect(delivered.implemented).toBe(true)
    const run = harness.cases.get(delivered.name)!
    const accessed = vi.fn((property: string | symbol) => { throw new Error(`Unexpected page access: ${String(property)}`) })
    harness.screenshots.mockClear()
    await expect(run({ page: new Proxy({}, { get: (_target, property) => accessed(property) }) },
      { project: { name: 'old' } })).rejects.toBe(harness.skipped)
    expect(accessed).not.toHaveBeenCalled()
    expect(harness.screenshots).not.toHaveBeenCalled()
    expect(harness.reason).toBe(delivered.oldCapture!.deferredReason)

    const page = inertPage()
    await run({ page }, { project: { name: 'new' } })
    expect(page.goto).toHaveBeenCalledExactlyOnceWith('/' + delivered.hash)
    expect(harness.screenshots).toHaveBeenCalledExactlyOnceWith(delivered.selector, `${delivered.name}.png`, {
      animations: 'disabled', maxDiffPixelRatio: 0.02,
    })
  })

  for (const name of sandboxNames) for (const project of ['old', 'new']) {
    it(`${project}/${name} skips before any page access, including navigation, scripts and controls`, async () => {
      const accessed = vi.fn((property: string | symbol) => { throw new Error(`Unexpected page access: ${String(property)}`) })
      const page = new Proxy({}, { get: (_target, property) => accessed(property) })
      harness.screenshots.mockClear()
      await expect(harness.cases.get(name)!({ page }, { project: { name: project } })).rejects.toBe(harness.skipped)
      expect(accessed).not.toHaveBeenCalled()
      expect(harness.screenshots).not.toHaveBeenCalled()
      expect(harness.reason).toBe(project === 'old'
        ? REGIONS.find(region => region.name === name)!.oldCapture!.deferredReason
        : 'Region awaits its implementation issue')
    })
  }

  for (const project of ['old', 'new']) it(`preserves every pre-existing ${project} route, selector, action and pixel check`, async () => {
    const originalNames: string[] = existing.map(([name]) => name)
    expect(REGIONS.filter(region => originalNames.includes(region.name)).map(region =>
      [region.name, region.hash, region.selector, region.action, region.theme],
    )).toEqual(existing.map(([name, hash, selector, action, theme]) => [name, hash, selector, action, theme]))
    for (const [name, hash, selector, action, theme] of existing) {
      const region = REGIONS.find(candidate => candidate.name === name)!
      expect(region.implemented).toBe(true)
      expect(region.oldCapture).toBeUndefined()
      const page = inertPage()
      harness.screenshots.mockClear()
      await harness.cases.get(name)!({ page }, { project: { name: project } })
      expect(page.goto).toHaveBeenCalledExactlyOnceWith('/' + hash)
      const clicks = []
      if (action === 'fitting' || action === 'info') clicks.push('.library-row')
      if (action === 'settings') clicks.push('link:设置')
      if (action === 'about') clicks.push('link:开发者介绍')
      if (action === 'info') clicks.push('#ship', 'menuitem:查看信息')
      if (theme === 'light') clicks.push('button:☼ 日间')
      expect(page.clicks).toEqual(clicks)
      expect(harness.screenshots).toHaveBeenCalledExactlyOnceWith(selector, `${name}.png`, {
        animations: 'disabled', maxDiffPixelRatio: 0.02,
      })
    }
  })

  it('does not globally skip pending old regions', async () => {
    const region = REGIONS[0]!
    const original = region.implemented
    try {
      region.implemented = false
      const page = inertPage()
      await harness.cases.get(region.name)!({ page }, { project: { name: 'old' } })
      expect(page.goto).toHaveBeenCalledExactlyOnceWith('/#library')
    } finally { region.implemented = original }
  })
})
