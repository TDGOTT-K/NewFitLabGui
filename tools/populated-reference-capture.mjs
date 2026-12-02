// Additive capture only. Never invokes Playwright's snapshot updater or legacy capture sweep.
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { closeSync, existsSync, lstatSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createInterface } from 'node:readline'

export const SCENARIOS = Object.freeze([
  'library-populated', 'library-category', 'library-tags-notes', 'library-row-menu',
  'library-new-dialog', 'library-rename-dialog', 'library-delete-dialog',
  'fitting-populated', 'fitting-module-menu', 'fitting-ammo-menu', 'fitting-state-menu',
  'fitting-hover', 'fitting-drag', 'fitting-numeric-inspector',
  'browser-expanded', 'browser-search', 'browser-hover',
  ...['module', 'ship'].flatMap(kind => ['attributes', 'traits', 'effects', 'requirements', 'description', 'variations']
    .map(tab => `item-${kind}-${tab}`)),
  'characters-expanded', 'characters-level-editor', 'characters-all-v', 'characters-custom',
  'characters-plan', 'fitting-pilot-picker', 'share', 'import', 'settings', 'accounts',
])
const PROTECTED = [
  'header-library', 'header-characters', 'header-fitting', 'header-light', 'library-tree', 'library-row',
  'library-light', 'fitting-title', 'equipment-browser', 'fitting-slots', 'fitting-inspector',
  'fitting-status', 'characters', 'settings', 'about', 'item-info',
]
const ACTIONS = new Set(['click', 'contextmenu', 'hover', 'fill', 'press', 'drag'])
const SELECTOR_ROOTS = ['#library-page', '#library-nav', '#library-list', '#library-search', '.library-row',
  '#menu', '#flow-dialog', '#editor-page', '#slots', '.slot', '.fitting', '.browser', '#tree', '#search',
  '.inspector', '#ship', '#info-window', '#info-content', '#characters-page', '.character-action-dialog',
  '.character-context-menu', '.loadout-management', '#pilot-picker', '#pilot', '#app-settings', '#export-fit',
  '#import-fit-image', '#theme', '#nav-library', '#manage-characters']
const STORAGE = new Set(['fitlab-pilot-folders', 'fitlab-plan-folders'])
// These menu states depend on returned charge policy or module state declarations.
// A static Library listing does not need either.
const CAPABILITY_SCENARIOS = new Set(['fitting-ammo-menu', 'fitting-state-menu'])
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const within = (parent, child) => {
  const part = relative(parent, child)
  return part !== '' && !part.startsWith('..' + sep) && part !== '..' && !isAbsolute(part)
}

export function selector(value) {
  if (typeof value !== 'string' || value.length > 400 || /[\r\n]|,|>>/.test(value) ||
      !SELECTOR_ROOTS.some(root => value === root || value.startsWith(root + ' ') ||
        value.startsWith(root + '[') || value.startsWith(root + '.') || value.startsWith(root + ':'))) {
    throw new Error('Explicit source-owned selector required')
  }
  return value
}

export function selectScenario(document, name, theme) {
  if (!SCENARIOS.includes(name) || !['dark', 'light'].includes(theme)) throw new Error('Explicit finite scenario/theme required')
  const populated = document.populatedReference
  if (populated?.version !== 1 || !Array.isArray(populated.scenarios)) throw new Error('populatedReference version1 scenarios required')
  const matches = populated.scenarios.filter(row => row.name === name)
  if (matches.length !== 1) throw new Error(`Exactly one fixture state required: ${name}`)
  const state = matches[0]
  if (!['#library', '#characters'].includes(state.hash) || typeof state.requiresCalculation !== 'boolean' ||
      typeof state.readyText !== 'string' || !state.readyText.trim()) throw new Error('Explicit route/calculation/readiness declaration required')
  selector(state.selector)
  selector(state.readySelector)
  if (!Array.isArray(state.actions) || state.actions.length > 40) throw new Error('Bounded explicit action sequence required')
  for (const action of state.actions) {
    if (!ACTIONS.has(action.kind)) throw new Error('Only intended UI actions admitted; no scripts/style changes')
    selector(action.selector)
    if (action.kind === 'drag') {
      selector(action.target)
      if (action.hold !== undefined && typeof action.hold !== 'boolean') throw new Error('Explicit drag hold boolean required')
    }
    if (action.kind === 'fill' && typeof action.value !== 'string') throw new Error('Explicit fill text required')
    if (action.kind === 'press' && !['Enter', 'Escape', 'Tab', 'ArrowDown', 'ArrowRight', 'Space'].includes(action.value)) {
      throw new Error('Explicit navigation key required')
    }
  }
  for (const [key, value] of Object.entries(state.localStorage ?? {})) {
    if (!STORAGE.has(key) || typeof value !== 'string') throw new Error('Only synthetic folder preferences admitted')
    JSON.parse(value)
  }
  // Never permit a fixture author to label the successful-numeric region as non-calculation.
  if (name === 'fitting-numeric-inspector' && !state.requiresCalculation) throw new Error('Genuine calculation is mandatory for numeric inspector')
  return structuredClone(state)
}

export function inventory(repo) {
  const directory = join(repo, 'reference', 'old-ui')
  const result = {}
  for (const name of readdirSync(directory).sort()) {
    const path = join(directory, name)
    if (lstatSync(path).isSymbolicLink() || !lstatSync(path).isFile()) throw new Error('Ordinary frozen reference files required')
    result['reference/old-ui/' + name] = sha(readFileSync(path))
  }
  for (const name of PROTECTED) if (!result[`reference/old-ui/${name}.png`]) throw new Error(`Protected reference absent: ${name}`)
  // Preserve every declaration, including pending flags, explicit/default tolerances and selectors.
  result['tests/visual/regions.ts'] = sha(readFileSync(join(repo, 'tests', 'visual', 'regions.ts')))
  return result
}

export function verifyInventory(repo, before) {
  if (JSON.stringify(inventory(repo)) !== JSON.stringify(before)) throw new Error('Protected references/region declarations changed during capture')
}

export function outputPath(directory, name, theme) {
  if (!SCENARIOS.includes(name) || !['dark', 'light'].includes(theme)) throw new Error('New finite capture name required')
  const path = resolve(directory, `populated-${name}-${theme}.png`)
  if (!within(resolve(directory), path) || existsSync(path)) throw new Error('Refusing existing or unconfined output path')
  return path
}

export function exclusiveImage(path, bytes) {
  // wx also closes the check/write race: no screenshot API is ever given an overwrite-capable path.
  const fd = openSync(path, 'wx')
  try { writeFileSync(fd, bytes) } finally { closeSync(fd) }
}

export function ownOrigin(url, origin) {
  const target = new URL(url)
  return target.protocol === 'http:' && !target.username && !target.password && target.origin === origin
}

async function unique(page, value) {
  const target = page.locator(selector(value))
  // The normal locator wait owns asynchronous mounting and strict ambiguity failure.
  // A pre-wait count can observe zero during legitimate navigation/dialog rendering.
  await target.waitFor({ state: 'visible' })
  if (await target.count() !== 1) throw new Error(`Expected exactly one explicit source element: ${value}`)
  return target
}

export async function executeState(page, state, theme) {
  await page.addInitScript(({ storage }) => {
    localStorage.setItem('fitlab-language', 'zh-CN')
    for (const [key, value] of Object.entries(storage)) localStorage.setItem(key, value)
  }, { storage: state.localStorage ?? {} })
  await page.goto('/' + state.hash)
  if (theme === 'light') await (await unique(page, '#theme')).click()
  for (const action of state.actions) {
    const element = await unique(page, action.selector)
    if (action.kind === 'contextmenu') await element.click({ button: 'right' })
    else if (action.kind === 'drag') {
      const target = await unique(page, action.target)
      if (action.hold) {
        const from = await element.boundingBox(), to = await target.boundingBox()
        if (!from || !to) throw new Error('Visible source/destination bounds required for drag')
        await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
        await page.mouse.down()
        await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 })
        // Genuine pointer remains held for the screenshot; closing the owned context releases it.
      } else await element.dragTo(target)
    }
    else if (action.kind === 'fill' || action.kind === 'press') await element[action.kind](action.value)
    else await element[action.kind]()
  }
  // Exact state assertion, not an idle signal or a forced DOM/style rewrite.
  const ready = await unique(page, state.readySelector)
  await ready.filter({ hasText: state.readyText }).waitFor({ state: 'visible' })
  await page.evaluate(() => document.fonts.ready)
  if (await page.evaluate(() => document.body.classList.contains('light')) !== (theme === 'light')) {
    throw new Error('Old UI did not apply requested theme')
  }
  return unique(page, state.selector)
}

export function startServer({ repo, oldRoot, fixture, runDirectory, loadoutCatalog, port = 5328, python = 'python' }) {
  const args = ['-I', '-B', join(repo, 'tools', 'populated-reference-server.py'),
    '--old-root', oldRoot, '--fixture', fixture, '--run-directory', runDirectory, '--port', String(port)]
  if (loadoutCatalog !== undefined) args.push('--loadout-catalog', loadoutCatalog)
  const child = spawn(python, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  let stderr = ''
  child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-8000) })
  const ready = new Promise((accept, reject) => {
    const lines = createInterface({ input: child.stdout })
    child.once('error', reject)
    child.once('exit', code => reject(new Error(`Owned reference server exited${code}: ${stderr}`)))
    lines.once('line', line => {
      try {
        const identity = JSON.parse(line)
        if (identity.pid !== child.pid || identity.url !== `http://127.0.0.1:${port}`) throw new Error('Owned server identity mismatch')
        accept(identity)
      } catch (error) { reject(error) }
    })
  })
  const exited = new Promise((accept, reject) => {
    child.once('error', reject)
    child.once('exit', code => code === 0 ? accept() : reject(new Error(`Owned reference server exit${code}: ${stderr}`)))
  })
  // Prevent an unhandled exit rejection while readiness is pending; stop() still observes it.
  void exited.catch(() => {})
  return { ready, stop: async () => { if (!child.stdin.destroyed) child.stdin.end(); await exited } }
}

export function requireCaptureAvailability(identity, state) {
  if (state.requiresCalculation && !identity.calculation?.available) throw new Error(identity.calculation?.reason ?? 'Verified calculation unavailable')
  const catalog = identity.metadata?.loadoutCatalog
  if (!catalog?.available) throw new Error(catalog?.reason ?? 'Verified loadout catalog unavailable')
  if (CAPABILITY_SCENARIOS.has(state.name)) {
    const capabilities = identity.metadata?.typeCapabilities
    if (capabilities?.available !== true) {
      throw new Error(capabilities?.reason ?? 'Verified legacy catalog_item capabilities unavailable')
    }
  }
}

export async function capture({ repo, oldRoot, outputRoot, loadoutCatalog, name, theme, chromium, port = 5328, serverFactory = startServer }) {
  const fixture = join(repo, 'reference', 'fixture.json')
  const bytes = readFileSync(fixture)
  const state = selectScenario(JSON.parse(bytes), name, theme)
  const before = inventory(repo)
  if (existsSync(join(repo, 'reference', 'old-ui', `populated-${name}-${theme}.png`))) {
    throw new Error('Refusing to recapture a name with an existing frozen reference')
  }
  const allowedRoots = [resolve('D:/AO-Scratch-NewFitLabGui'), resolve(repo, 'output')]
  const parent = realpathSync(outputRoot)
  if (!allowedRoots.some(root => parent === root || within(root, parent))) throw new Error('Capture output must stay in internal GUI scratch or repository output')
  const directory = mkdtempSync(join(parent, 'populated-reference-'))
  const destination = outputPath(directory, name, theme)
  const server = serverFactory({ repo, oldRoot, fixture, runDirectory: join(directory, 'state'), loadoutCatalog, port })
  let browser
  try {
    const identity = await server.ready
    if (identity.fixtureSha256 !== sha(bytes)) throw new Error('Server input provenance mismatch')
    requireCaptureAvailability(identity, state)
    browser = await chromium.launch()
    // Every capture owns its own process/context, including storage, routing and server state.
    const context = await browser.newContext({ baseURL: identity.url, viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1, locale: 'zh-CN', colorScheme: theme, serviceWorkers: 'block' })
    const external = [], pageErrors = []
    await context.route('**/*', async route => {
      if (!ownOrigin(route.request().url(), identity.url)) {
        external.push(route.request().url())
        return route.abort('blockedbyclient')
      }
      return route.continue()
    })
    const page = await context.newPage()
    page.on('pageerror', error => pageErrors.push(error.message))
    const target = await executeState(page, state, theme)
    await target.evaluate(async element => {
      const visible = [...element.querySelectorAll('img')].filter(image => {
        const bounds = image.getBoundingClientRect()
        return image.checkVisibility() && bounds.width > 0 && bounds.bottom > 0 && bounds.top < innerHeight
      })
      await Promise.all(visible.map(image => image.decode())) // Missing art must not silently become a reference.
    })
    if (external.length || pageErrors.length) throw new Error(`Capture prerequisites unresolved: ${JSON.stringify({ external, pageErrors })}`)
    const image = await target.screenshot({ animations: 'disabled' })
    verifyInventory(repo, before)
    exclusiveImage(destination, image)
    return { destination, sha256: sha(image), fixtureSha256: sha(bytes), source: identity, name, theme,
      region: { name: `populated-${name}-${theme}`, hash: state.hash, selector: state.selector, theme, implemented: false,
        oldCapture: { url: '/', selector: state.selector, deferredReason: 'Frozen additive reference; use only the explicit populated capture driver, never the legacy update sweep.' } } }
  } finally {
    try { if (browser) await browser.close() } finally {
      try { await server.stop() } finally { verifyInventory(repo, before) }
    }
  }
}

async function main() {
  const keys = ['--scenario', '--theme', '--old-root', '--output-root', '--loadout-catalog']
  const pairs = process.argv.slice(2)
  if (pairs.length !== keys.length * 2) throw new Error('Require exact ' + keys.join(' ') + ' arguments')
  const args = Object.fromEntries(keys.map((_, index) => [pairs[index * 2], pairs[index * 2 + 1]]))
  if (!keys.every(key => Object.hasOwn(args, key) && args[key])) throw new Error('Require exact ' + keys.join(' ') + ' arguments')
  if (process.platform !== 'win32') throw new Error('Frozen references require Windows Chromium')
  const { chromium } = await import('@playwright/test')
  const result = await capture({ repo: resolve(dirname(fileURLToPath(import.meta.url)), '..'),
    oldRoot: resolve(args['--old-root']), outputRoot: resolve(args['--output-root']),
    loadoutCatalog: resolve(args['--loadout-catalog']),
    name: args['--scenario'], theme: args['--theme'], chromium })
  console.log(JSON.stringify(result))
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => { console.error(error.message); process.exitCode = 1 })
}
