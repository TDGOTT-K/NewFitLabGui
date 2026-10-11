// Supplemental read-only CSS/geometry check, not frozen pixel acceptance.
// Old HTML/CSS are served by the isolated fixture server. Its battle bundle is blocked;
// no old rules, scene sessions, recording files or personal state are read or executed.
// Fixed GUI-only DOM fills the dynamic chrome. No images are captured or written.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium, expect } from '@playwright/test'

assert.equal(process.platform, 'win32', 'Style parity must use Windows Chromium')
const scene = JSON.parse(readFileSync(new URL('../reference/fixture.json', import.meta.url), 'utf8')).sandbox
const oldRoot = process.env.FITLAB_OLD_ROOT ?? 'D:/AI/GPT6/EVE-FitLab'
const chromeSources = Object.fromEntries(['ship-hud', 'hud-tools'].map(name => [
  `/experiments/sandbox3d/${name}.js`, readFileSync(`${oldRoot}/experiments/sandbox3d/${name}.js`, 'utf8'),
]))
const browser = await chromium.launch()
const properties = ['display', 'boxSizing', 'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing',
  'color', 'backgroundColor', 'backgroundImage', 'borderTopWidth', 'borderTopStyle', 'borderTopColor',
  'borderBottomWidth', 'borderBottomColor', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
  'gridTemplateColumns', 'gap', 'textAlign', 'opacity', 'overflowX', 'overflowY', 'boxShadow', 'textShadow', 'filter', 'borderRadius']
const selectors = ['.fleet.panel', '.fleet .section-title', '.overview-tabs', '.overview-tabs button',
  '.overview-columns', '.overview-columns button', '.ship-row', '.ship-row strong', '.ship-row small',
  '.overview-distance', '#workbench', '.workbench-bar', '.workbench-content', '#source-code', '.editor-status',
  '.watch', '.debug-tabs', '.debug-tabs button', '#decision-time', '#watch-state', '.playback button', '.playback strong',
  '#ship-hud', '.hud-action', '.hud-caption', '.hud-caption b', '.hud-caption small', '.hud-caption + svg',
  '.hud-arc-track', '.hud-layer-value', '.hud-cap-cell', '.view-tools', '.view-tools button',
  '#ship-modules', '.module-rack', '.module-cell', '.module-ring-track']

try {
  for (const theme of ['dark', 'light']) {
    const oldContext = await browser.newContext({ viewport: { width: 1440, height: 832 }, locale: 'zh-CN', serviceWorkers: 'block' })
    const newContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', serviceWorkers: 'block' })
    try {
      // Only static old resources. In particular, never run the sandbox entry bundle.
      await oldContext.route('**/*', route => {
        const request = route.request(), url = new URL(request.url())
        const chromeModule = ['/experiments/sandbox3d/ship-hud.js', '/experiments/sandbox3d/hud-tools.js'].includes(url.pathname)
        if (url.origin !== 'http://127.0.0.1:5327' || request.method() !== 'GET' || url.pathname.startsWith('/api/') || url.pathname.endsWith('.js') && !chromeModule) return route.fulfill({ status: 503, body: '' })
        if (chromeModule) return route.fulfill({ contentType: 'text/javascript', body: chromeSources[url.pathname] })
        return route.continue()
      })
      const oldPage = await oldContext.newPage(), newPage = await newContext.newPage()
      await newPage.addInitScript(() => localStorage.setItem('fitlab-language', 'zh-CN'))
      await oldPage.goto('http://127.0.0.1:5327/after-hours/sandbox.html')
      await newPage.goto('http://127.0.0.1:5310/#sandbox')
      if (theme === 'light') {
        await oldPage.evaluate(() => document.documentElement.classList.add('light'))
        await newPage.getByRole('button', { name: '☼ 日间', exact: true }).click()
      }
      await newPage.locator('#script').click()
      await oldPage.evaluate(async scene => {
        const $ = selector => document.querySelector(selector)
        document.body.classList.add('workbench-open')
        // Independently construct the old overview's dynamic, non-engine presentation.
        $('.fleet .section-title').innerHTML = `战场总览 <span>02 CONTACTS</span><button class="window-fold">−</button>`
        const tabs = document.createElement('nav'); tabs.className = 'overview-tabs'
        tabs.innerHTML = '<button aria-pressed="true">全部</button><button>蓝方</button><button>红方</button>'
        $('.overview-columns').before(tabs)
        $('.overview-columns').innerHTML = '<span></span>' + ['距离', '名称', '类型', '速度'].map((name, index) => `<button class="${index === 0 ? 'sorted' : ''}">${name}<i>${index === 0 ? '▴' : ''}</i></button>`).join('')
        for (const [index, contact] of scene.contacts.entries()) {
          const row = document.createElement('button'); row.className = 'ship-row'; row.setAttribute('aria-pressed', String(index === 0))
          row.innerHTML = '<span class="ship-class-icon"></span><span class="overview-distance">—</span><strong></strong><small></small><span class="overview-speed">—</span>'
          row.querySelector('strong').textContent = contact.name; row.querySelector('small').textContent = contact.type
          $('#roster').append(row)
        }
        const status = document.createElement('div'); status.className = 'overview-status'; status.textContent = '2 / 2 艘 · 速度 m/s'; $('#roster').after(status)
        $('.scope').innerHTML = '固定样例 · 非实时战斗<details><summary>场景来源与范围</summary><p></p></details>'
        $('.scope p').textContent = scene.provenance
        $('#workbench').hidden = false
        $('#team-select').innerHTML = '<option>蓝方 · blue</option><option>红方 · red</option>'
        $('#source-code').value = scene.script
        $('#source-code').focus()
        $('#draft-state').textContent = '固定样例草稿'
        $('#download-script').remove()
        $('#code-position').textContent = `1 行 · ${scene.script.length} / 65536`
        $('.editor-status span:last-child').textContent = 'JavaScript · 仅内存草稿 · 不执行'
        $('.debug-tabs button').setAttribute('aria-selected', 'true')
        $('#decision-time').textContent = 'FIXTURE · T+12s · 未连接'
        $('#watch-state').textContent = '无引擎 Memory；此处仅为 GUI 草稿。'
        $('#clock').textContent = scene.timeLabel
        $('#loading').remove()
        // Audited presentation modules only: initialize SVG geometry, never call update()
        // (which expects engine observations). No battle/runtime/recording module loads.
        const { createShipHud } = await import('/experiments/sandbox3d/ship-hud.js')
        const { mountHudTools } = await import('/experiments/sandbox3d/hud-tools.js')
        createShipHud($('#ship-hud'))
        $('#hud-action').textContent = '固定样例 · 导航状态不可用'
        $('#hud-ship').textContent = scene.contacts[0].name
        $('.hud-caption small').textContent = '固定观察视角 · 非引擎结果'
        document.querySelectorAll('.hud-layer-value').forEach(node => node.textContent = '—')
        $('#hud-cap-value').textContent = '—'
        $('#hud-speed').textContent = '— m/s'
        $('#paths').remove()
        mountHudTools($('#ship-hud'), $('.view-tools'))
        $('#tactical').setAttribute('aria-pressed', 'true')
        for (const rack of scene.racks) {
          const row = document.createElement('div'); row.className = 'module-rack'; row.innerHTML = `<small>${rack.name}</small>`
          for (let index = 0; index < rack.slots; index++) {
            const cell = document.createElement('div'); cell.className = 'module-cell'
            cell.innerHTML = '<span class="module-face">—</span><svg viewBox="0 0 52 52"><circle class="module-ring-track" cx="26" cy="26" r="24"/></svg>'
            row.append(cell)
          }
          $('#ship-modules').append(row)
        }
      }, scene)
      const differences = []
      for (const selector of selectors) {
        const extract = (element, keys) => {
          const style = getComputedStyle(element)
          return Object.fromEntries(keys.map(key => [key, style[key]]))
        }
        const expected = await oldPage.locator(selector).first().evaluate(extract, properties)
        const actual = await newPage.locator('#sandbox-page ' + selector).first().evaluate(extract, properties)
        for (const key of properties) if (actual[key] !== expected[key]) differences.push(`${selector} ${key}: ${actual[key]} != ${expected[key]}`)
      }
      for (const selector of ['.fleet.panel', '#workbench', '#source-code', '.watch', '#ship-hud', '#ship-modules']) {
        const oldBounds = await oldPage.locator(selector).boundingBox(), newBounds = await newPage.locator('#sandbox-page ' + selector).boundingBox()
        if (JSON.stringify({ ...newBounds, y: newBounds.y - 68 }) !== JSON.stringify(oldBounds)) differences.push(`${selector} relative geometry: ${JSON.stringify({ ...newBounds, y: newBounds.y - 68 })} != ${JSON.stringify(oldBounds)}`)
      }
      assert.equal(differences.length, 0, `${theme} chrome differences:\n${differences.join('\n')}`)
      console.log(`PASS ${theme}: ${selectors.length} chrome computed-style samples + overview/editor/HUD/module geometry; no frozen pixel coverage claimed`)
    } finally { await oldContext.close(); await newContext.close() }
  }
} finally { await browser.close() }
