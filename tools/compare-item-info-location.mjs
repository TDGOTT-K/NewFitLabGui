// Supplemental active public-handler comparison, not an old-runtime/baseline refresh.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve, join } from 'node:path'
import { chromium, expect } from '@playwright/test'

const require = createRequire(import.meta.url)
const { HostTransport, hostOptions } = require('../desktop/host-transport.cjs')
const { registerHostIpc } = require('../desktop/host-ipc.cjs')
const phase = process.argv[2], directory = resolve(process.argv[3])
assert(['before', 'after'].includes(phase))
mkdirSync(dirname(directory), { recursive: true }); mkdirSync(directory)
const sources = Object.fromEntries(['app.js', 'style.css', 'index.html'].map(file =>
  [file, readFileSync(join('D:/AI/GPT6/EVE-FitLab', file), 'utf8')]))
const fingerprints = Object.fromEntries(Object.entries(sources).map(([file, source]) => [file, createHash('sha256').update(source).digest('hex')]))
const transport = new HostTransport(hostOptions()), exchanges = []
let invoke
registerHostIpc({ handle: (_channel, handler) => { invoke = handler } }, { async request(method, params) {
  const result = await transport.request(method, params)
  exchanges.push({ method, params: structuredClone(params), result: structuredClone(result) }); return result
} }, () => true)
const browser = await chromium.launch()
const evidence = { phase, fingerprints, exchanges, comparison: [],
  boundary: 'Isolated exact active locateItem + title onclick and full public CSS. No old runtime/service/private state. New renderer uses real reviewed Host via unchanged IPC admission; not native.' }
try {
  for (const theme of ['dark', 'light']) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await page.exposeFunction('actualHostCall', (operation, params) => invoke({}, operation, params))
    await page.addInitScript(({ theme }) => {
      localStorage.setItem('fitlab-language', 'en'); localStorage.setItem('fitlab.theme', theme)
      const call = (operation, params = {}) => window.actualHostCall(operation, params)
      window.fitlabEngine = { engineInfo: () => call('engineInfo'), evaluateFit: params => call('evaluateFit', params),
        searchCatalog: params => call('searchCatalog', params), catalogType: params => call('catalogType', params), catalogCharges: params => call('catalogCharges', params) }
    }, { theme })
    await page.route('https://images.evetech.net/**', route => route.abort())
    await page.goto(`${process.env.FITLAB_COMPARE_URL ?? 'http://127.0.0.1:5369'}/#library`)
    await page.locator('.library-row').click()
    await page.locator('.slot[data-rack="high"][data-index="2"] .module').click()
    await page.locator('#search').fill('200mm AutoCannon II')
    await page.locator('#tree [data-id="2889"]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Show info', exact: true }).click()
    await expect(page.locator('#info-window')).toHaveAttribute('data-source', 'engine')
    await expect(page.locator('#info-window h2')).toHaveText('200mm AutoCannon II')
    await page.locator('#search').fill('no-matching-location-fixture')
    await expect(page.locator('#count')).toHaveText('0 items')
    const title = page.locator('#info-title')
    await title.hover()
    const measure = () => page.evaluate(() => {
      const title = document.querySelector('#info-title'), row = document.querySelector('#tree [data-id="2889"]'), css = getComputedStyle(title)
      return { query: document.querySelector('#search').value, focused: document.activeElement?.getAttribute('data-id'),
        rackSelected: document.querySelector('.slot[data-rack="high"][data-index="2"]').classList.contains('selected'),
        visible: Boolean(row?.checkVisibility()), located: Boolean(row?.classList.contains('located')), open: Boolean(document.querySelector('#info-window')),
        row: row ? { border: getComputedStyle(row).borderColor, background: getComputedStyle(row).backgroundColor } : null,
        title: { tag: title.tagName, cursor: css.cursor, color: css.color, fontSize: css.fontSize, lineHeight: css.lineHeight, decoration: css.textDecorationLine } }
    })
    const current = { before: await measure() }
    await page.screenshot({ path: join(directory, `new-${theme}-before.png`) })
    await title.click()
    if (phase === 'after') { await expect(page.locator('#search')).toHaveValue(''); await expect(page.locator('#tree [data-id="2889"]')).toBeFocused() }
    current.after = await measure()
    await page.screenshot({ path: join(directory, `new-${theme}-after.png`) })
    const old = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await old.route('**/*', route => route.abort())
    await old.setContent('<body><main><aside class="browser"><input id="search" value="no-matching-location-fixture"><div id="tree"></div></aside></main><section id="info-window" style="left:465px;top:100px"><div class="info-titlebar"><a id="info-title" href="#">Equipment › 200mm AutoCannon II</a><button id="info-close">×</button></div><div id="info-content">200mm AutoCannon II</div></section></body>')
    const previous = await old.evaluate(({ sources, theme }) => {
      const style = document.createElement('style'); style.textContent = sources['style.css']; document.head.append(style)
      document.body.classList.toggle('light', theme === 'light')
      const start = sources['app.js'].indexOf('function locateItem(t){'), end = sources['app.js'].indexOf('\nfunction clampInfo', start)
      const active = sources['app.js'].slice(start, end)
      const wiring = sources['app.js'].match(/\$\('#info-title'\)\.onclick=e=>\{.*?\};/)[0]
      const t = { id: 2889, kind: 'module', name: '200mm AutoCannon II', path: ['舰船装备', '炮台'], meta: 'Tech II' }
      window.locationEvents = []
      new Function('t', 'events', `const $=s=>document.querySelector(s), catalog=[], fighterBrowserItems=()=>[], abyssalLibrary={active:false};
        let filter={key:'high-2'}, selectedSlots=new Set(['high-2']), treeOpen=new Set(); window.oldSelected=selectedSlots; const cancelInstallPreview=()=>events.push('cancel-preview'), say=text=>events.push(text), renderSlots=()=>events.push('render-slots');
        const renderTree=()=>{events.push({query:$('#search').value,filter,expanded:[...treeOpen]}); $('#tree').innerHTML='<details open><summary>舰船装备</summary><div class="item" data-id="2889" tabindex="0">200mm AutoCannon II</div></details>'};
        ${active}\n${wiring}`)(t, window.locationEvents)
      return { titleWiring: wiring, activeHandler: active }
    }, { sources, theme })
    await old.locator('#info-title').hover()
    previous.title = await old.locator('#info-title').evaluate(el => { const s=getComputedStyle(el);return {tag:el.tagName,cursor:s.cursor,color:s.color,fontSize:s.fontSize,lineHeight:s.lineHeight,decoration:s.textDecorationLine} })
    await old.screenshot({ path: join(directory, `old-${theme}-before.png`) })
    await old.locator('#info-title').click()
    previous.after = await old.evaluate(() => ({ query: document.querySelector('#search').value, focused: document.activeElement?.getAttribute('data-id'),
      selectedSlots: [...window.oldSelected],
      located: document.querySelector('.item').classList.contains('located'), open: !document.querySelector('#info-window').hidden, events: window.locationEvents,
      row: { border: getComputedStyle(document.querySelector('.item')).borderColor, background: getComputedStyle(document.querySelector('.item')).backgroundColor } }))
    assert.equal(previous.after.query, ''); assert.equal(previous.after.focused, '2889'); assert(previous.after.located)
    assert.deepEqual(previous.after.selectedSlots, ['high-2'])
    if (phase === 'after') { assert(current.after.rackSelected); assert.deepEqual(current.after.title, previous.title); assert.deepEqual(current.after.row, previous.after.row) }
    await old.screenshot({ path: join(directory, `old-${theme}-after.png`) })
    evidence.comparison.push({ theme, previous, current })
    await old.close(); await page.close()
  }
} catch (error) { evidence.error = String(error); throw error }
finally { await browser.close(); transport.dispose(); writeFileSync(join(directory, 'comparison.json'), JSON.stringify(evidence, null, 2), { flag: 'wx' }) }
console.log(JSON.stringify({ directory, comparison: evidence.comparison }, null, 2))
