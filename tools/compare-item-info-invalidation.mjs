// Supplemental active-handler/public-CSS comparison. Never refreshes references
// or runs the old application/service. Current UI uses the reviewed real Host.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve, join } from 'node:path'
import { chromium, expect } from '@playwright/test'

const require = createRequire(import.meta.url)
const { HostTransport, hostOptions } = require('../desktop/host-transport.cjs')
const { registerHostIpc } = require('../desktop/host-ipc.cjs')
const lock = require('./host-artifact-lock.json')
const phase = process.argv[2]
assert(['before', 'after'].includes(phase), 'Supply before or after')
const directory = resolve(process.argv[3])
// Reject an existing destination before Host/browser startup or PNG capture.
// The final JSON's exclusive write alone cannot protect earlier screenshots.
mkdirSync(dirname(directory), { recursive: true })
mkdirSync(directory)
const oldRoot = 'D:/AI/GPT6/EVE-FitLab'
const sources = Object.fromEntries(['app.js', 'item-info.js', 'ship-info.js', 'style.css'].map(file =>
  [file, readFileSync(join(oldRoot, file), 'utf8')]))
const fingerprints = Object.fromEntries(Object.keys(sources).map(file => [file,
  createHash('sha256').update(readFileSync(join(oldRoot, file))).digest('hex')]))
const fixture = JSON.parse(readFileSync(new URL('../reference/fixture.json', import.meta.url), 'utf8'))
const transport = new HostTransport(hostOptions())
const exchanges = []
let invoke
registerHostIpc({ handle: (_channel, handler) => { invoke = handler } }, {
  async request(method, params) {
    const result = await transport.request(method, params)
    exchanges.push({ method, params: structuredClone(params), result: structuredClone(result) })
    return result
  },
}, () => true)
const browser = await chromium.launch()
const evidence = { phase, lock, fingerprints, fixture: fixture.fits[0], comparison: [], exchanges,
  boundary: 'Isolated old active invalidation handler and full public CSS, not the old runtime or engine. Current page uses real fixed Host.' }
try {
  const hull = await transport.request('catalog.type', { typeId: fixture.fits[0].shipId })
  const skills = await Promise.all(hull.requiredSkills.map(skill => transport.request('catalog.type', { typeId: skill.skillTypeId })))
  evidence.actualHull = hull; evidence.actualSkills = skills
  for (const theme of ['dark', 'light']) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await page.exposeFunction('actualHostCall', (operation, params) => invoke({}, operation, params))
    await page.addInitScript(({ theme }) => {
      localStorage.setItem('fitlab-language', 'en'); localStorage.setItem('fitlab.theme', theme)
      const call = (operation, params = {}) => window.actualHostCall(operation, params)
      window.fitlabEngine = {
        engineInfo: () => call('engineInfo'), evaluateFit: params => call('evaluateFit', params),
        searchCatalog: params => call('searchCatalog', params), catalogType: params => call('catalogType', params),
        catalogCharges: params => call('catalogCharges', params),
      }
    }, { theme })
    await page.route('https://images.evetech.net/**', route => route.abort())
    await page.goto(`${process.env.FITLAB_COMPARE_URL ?? 'http://127.0.0.1:5368'}/#library`)
    await page.locator('.library-row').click()
    await page.locator('#search').fill('200mm AutoCannon II')
    await page.locator('#tree [data-id="2889"]').dblclick()
    await page.locator('#ship').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Show Info', exact: true }).click()
    await page.locator('#info-window').getByRole('button', { name: 'Required skills', exact: true }).click()
    await expect(page.locator('.info-requirements')).toHaveAttribute('data-requirements-state', 'available')
    await expect(page.locator('[data-skill-id="3329"] b')).toHaveText('I')
    assert.equal(await page.locator('html').evaluate(root => root.classList.contains('light')), theme === 'light')
    const current = { before: await page.locator('#info-window').innerText() }
    await page.screenshot({ path: join(directory, `new-${theme}-before-undo.png`) })
    await page.locator('#undo').click()
    await expect(page.locator('.slot[data-rack="high"][data-index="0"] .module')).not.toContainText('200mm')
    if (phase === 'after') await expect(page.locator('#info-window')).toHaveCount(0)
    else await expect(page.locator('#info-window')).toBeVisible()
    current.after = { visible: await page.locator('#info-window').count() > 0,
      focus: await page.evaluate(() => document.activeElement?.id) }
    await page.screenshot({ path: join(directory, `new-${theme}-after-undo.png`) })

    const old = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await old.route('**/*', route => route.abort())
    await old.setContent('<body><button id="ship">Rifter</button><div class="inspector"></div><span id="engine-status"></span><div id="info-window" style="left:465px;top:100px"><div class="info-titlebar"><span id="info-title">Rifter</span><button id="info-close">×</button></div><div id="info-content"></div></div></body>')
    const previous = await old.evaluate(({ sources, hull, skills, theme }) => {
      document.body.classList.toggle('light', theme === 'light')
      const style = document.createElement('style'); style.textContent = sources['style.css']; document.head.append(style)
      const esc = text => String(text ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]))
      const data = { requiredSkills: hull.requiredSkills.map(skill => ({ skillTypeId: skill.skillTypeId, level: skill.level })) }
      const catalog = skills.map(skill => ({ id: skill.type.typeId, name: skill.type.name }))
      const markup = new Function(`${sources['ship-info.js'].replace('export function', 'function')}; return shipInfoMarkup` )()
      document.querySelector('#info-content').innerHTML = markup(data, catalog, { esc, local: text => text ?? '', number: String })
      document.querySelector('[data-info-pane="traits"]').hidden = true
      const schedule = sources['app.js'].split('\n').find(line => line.startsWith('function scheduleAnalysis('))
      const close = sources['app.js'].split('\n').find(line => line.startsWith('function closeInfo('))
      const events = []
      document.addEventListener('fitlab-calculation-invalidated', () => events.push('invalidated'))
      window.invalidateOld = new Function('events', `
        const $ = selector => document.querySelector(selector), infoOrigin = $('#ship');
        let analysisState, analysisVersion=0, analysisTimer;
        const updateScenarioStatus=()=>{}, cancelInstallPreview=()=>events.push('preview-cancelled'), refreshSlotMetrics=()=>{}, runAnalysis=()=>{};
        ${close}\n${schedule}\nscheduleAnalysis(); clearTimeout(analysisTimer); return events;
      `).bind(null, events)
      const row = document.querySelector('.ship-required-skill'), css = getComputedStyle(row)
      return { visible: !document.querySelector('#info-window').hidden, text: row.textContent,
        css: { display: css.display, padding: css.padding, color: css.color, fontSize: css.fontSize, background: getComputedStyle(document.querySelector('#info-window')).backgroundColor } }
    }, { sources, hull, skills, theme })
    await old.screenshot({ path: join(directory, `old-${theme}-before-invalidation.png`) })
    const oldAfter = await old.evaluate(() => ({ events: window.invalidateOld(), visible: !document.querySelector('#info-window').hidden, focus: document.activeElement?.id }))
    assert.deepEqual(oldAfter, { events: ['invalidated', 'preview-cancelled'], visible: false, focus: 'ship' })
    await old.screenshot({ path: join(directory, `old-${theme}-after-invalidation.png`) })
    evidence.comparison.push({ theme, old: { before: previous, after: oldAfter }, current })
    await old.close(); await page.close()
  }
} finally {
  await browser.close(); transport.dispose()
  writeFileSync(join(directory, 'comparison.json'), JSON.stringify(evidence, null, 2), { flag: 'wx' })
}
console.log(JSON.stringify({ directory, comparison: evidence.comparison }, null, 2))
