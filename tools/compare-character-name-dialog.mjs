// Supplemental active-handler/computed-style evidence; never refreshes frozen references.
// node tools/compare-character-name-dialog.mjs before|after <new-evidence-dir> [isolated-production-dist]
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve, join, sep } from 'node:path'
import { chromium, expect } from '@playwright/test'

const require = createRequire(import.meta.url)
const { HostTransport, hostOptions } = require('../desktop/host-transport.cjs')
const { registerHostIpc } = require('../desktop/host-ipc.cjs')
const phase = process.argv[2], directory = resolve(process.argv[3])
assert(['before', 'after'].includes(phase))
mkdirSync(dirname(directory), { recursive: true }); mkdirSync(directory)
const sources = Object.fromEntries(['character-manager.js', 'style.css'].map(file =>
  [file, readFileSync(join('D:/AI/GPT6/EVE-FitLab', file), 'utf8')]))
const fingerprints = Object.fromEntries(Object.entries(sources).map(([file, source]) => [file, createHash('sha256').update(source).digest('hex')]))
assert.equal(fingerprints['character-manager.js'], '2059f59dea195a46282270e759d63c0bd9e338df821148652f77a7b6fd13d470')
assert.equal(fingerprints['style.css'], '7c040cb835146e5310e77f4368602f3273803e70bd7421fbf04bc9ea04e1e044')
const transport = new HostTransport(hostOptions()), exchanges = []
let invoke
registerHostIpc({ handle: (_channel, handler) => { invoke = handler } }, { async request(method, params) {
  const result = await transport.request(method, params)
  exchanges.push({ method, params: structuredClone(params), result: structuredClone(result) }); return result
} }, () => true)
const browser = await chromium.launch()
const evidence = { phase, fingerprints, exchanges, comparisons: [],
  boundary: 'Exact full active old character-manager public module and CSS in an isolated deterministic DOM; rendering/adjacent-service dependencies explicitly stubbed. No old application runtime, accounts or saves. New production renderer uses actual reviewed Host through unchanged IPC admission, not native-main proof.' }
// Optional isolated production build permits reproducing the actual-main bundle
// without changing this worktree, its current build or any frozen references.
const root = resolve(process.argv[4] ?? 'dist')
evidence.productionRoot = root
async function state(page) {
  return page.locator('.character-action-dialog[open]').evaluate(dialog => {
    const fields = ['width','height','boxSizing','paddingTop','paddingRight','paddingBottom','paddingLeft','marginTop','marginBottom','gap','fontFamily','fontSize','fontWeight','lineHeight','color','backgroundColor','borderTopWidth','borderTopColor','maxHeight','overflowY']
    const style = element => {
      const css = getComputedStyle(element)
      return Object.fromEntries(fields.map(field => [field, css[field]]))
    }
    const input = dialog.querySelector('input')
    return { compatMode: document.compatMode, focused: document.activeElement === input, activeTag: document.activeElement?.tagName,
      value: input.value, selection: [input.selectionStart,input.selectionEnd],
      styles: { dialog: style(dialog), form: style(dialog.querySelector('form')), head: style(dialog.querySelector('.flow-head')), close: style(dialog.querySelector('.flow-head button')), body: style(dialog.querySelector('.flow-body')), input: style(input), actions: style(dialog.querySelector('.character-dialog-actions')) } }
  })
}
try {
  for (const theme of ['dark', 'light']) {
    const current = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await current.exposeFunction('actualHostCall', (operation, params) => invoke({}, operation, params))
    await current.addInitScript(({ theme }) => {
      localStorage.setItem('fitlab-language', 'zh-CN'); localStorage.setItem('fitlab.theme', theme)
      localStorage.setItem('newfitlab.gui.characters.v1', JSON.stringify({ characters: [{ id: 'dialog-fixture', name: 'Fixture Pilot', folder: '', profile: { defaultLevel: 0, levels: { 3300: 3 } } }], folders: [] }))
      const call = (operation, params = {}) => window.actualHostCall(operation, params)
      window.fitlabEngine = { engineInfo: () => call('engineInfo'), evaluateFit: params => call('evaluateFit', params), searchCatalog: params => call('searchCatalog', params), catalogType: params => call('catalogType', params), catalogCharges: params => call('catalogCharges', params) }
    }, { theme })
    await current.route('https://images.evetech.net/**', route => route.abort())
    await current.route('http://dialog-comparison.localhost/**', route => {
      const pathname = new URL(route.request().url()).pathname
      const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname))
      return file.startsWith(root + sep) ? route.fulfill({ path: file }) : route.abort()
    })
    await current.goto('http://dialog-comparison.localhost/#characters')
    await expect(current.locator('#character-detail > .source-note')).toContainText('本地比较等级输入')
    const old = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await old.route('**/*', route => route.abort())
    // The actual old index.html has a doctype. Omitting it introduces a quirks-mode
    // form margin, which is a fixture error rather than a product style difference.
    await old.setContent('<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"></head><body><header><a id="nav-library" href="#library">装配库</a></header></body></html>')
    await old.evaluate(async ({ sources, theme }) => {
      const style = document.createElement('style'); style.textContent = sources['style.css']; document.head.append(style)
      document.body.classList.toggle('light', theme === 'light')
      const pointText = Object.assign(() => '—', { note: () => 'Unavailable fixture SP', group: () => '—', value: () => null })
      const deps = { editPilotAvatar: () => { throw new Error('Unexpected avatar use') }, pilotPortrait: () => '<span>◇</span>', copyDraftAvatar: () => {},
        installLoadoutManager: () => ({show(){},hide(){}}), installSkillHover: () => ({hide(){},bind(){}}),
        completeSkillPrerequisites: () => {throw new Error('Unexpected skill edit')}, skillPreset: () => {throw new Error('Unexpected preset')},
        createSkillPointDisplay: () => pointText, skillPointNote: () => '', matchesName: (t,q) => t.name.includes(q), getLocale: () => 'zh-CN', gameNameMarkup: t => t.name,
        readPilotFolders: () => ({folders:[],assignment:{}}),writePilotFolders(){},onPilotFoldersChanged(){},initializePilotFolders(){},orderedPilots: people => people,reorderPilot(){} }
      const script = sources['character-manager.js'].replace(/^import .*;\r?\n/gm, '').replace('export function installCharacterManager', 'function installCharacterManager')
      const install = new Function(...Object.keys(deps), `${script}\nreturn installCharacterManager`)(...Object.values(deps))
      const people = [{ id: 'dialog-fixture', name: 'Fixture Pilot', source: '自定义角色', skills: [{ skillTypeId:3300,level:3 }] }]
      window.fixtureApiCalls = []
      const manager = install({ api: async (method, data) => { window.fixtureApiCalls.push({method,data}); if(method === 'characters') return structuredClone(people); throw new Error('Unexpected old fixture service: '+method) },
        catalog: [{id:3300,name:'射击学',kind:'skill',path:['射击学']}] })
      await manager.show()
    }, { sources, theme })
    for (const action of ['创建副本','修改名称']) {
      const pair = {theme, action}
      evidence.comparisons.push(pair)
      for (const [label,page,selector] of [['old',old,'[data-character="dialog-fixture"]'],['new',current,'[data-id="dialog-fixture"]']]) {
        await page.locator(selector).click({button:'right'})
        await page.getByRole('menuitem',{name:action,exact:true}).click()
        await expect(page.locator('.character-action-dialog[open] input')).toBeVisible()
        pair[label] = await state(page)
        await page.screenshot({path:join(directory,`${label}-${theme}-${action === '创建副本' ? 'copy' : 'rename'}.png`)})
        await page.keyboard.type('Replacement Pilot')
        pair[label].openAfterTyping = !!await page.locator('.character-action-dialog[open]').count()
        pair[label].directTyping = pair[label].openAfterTyping ? await page.locator('.character-action-dialog[open] input').inputValue() : null
        await page.keyboard.press('Escape')
        await expect(page.locator('.character-action-dialog[open]')).toHaveCount(0)
      }
      assert.equal(pair.old.compatMode, 'CSS1Compat'); assert.equal(pair.new.compatMode, 'CSS1Compat')
      assert(pair.old.focused); assert.equal(pair.old.directTyping,'Replacement Pilot')
      if(phase === 'before') assert(!pair.new.focused)
      if(phase === 'after') { assert(pair.new.focused); assert.deepEqual(pair.new.selection,pair.old.selection); assert.equal(pair.new.directTyping,pair.old.directTyping); assert.deepEqual(pair.new.styles,pair.old.styles) }
    }
    await old.close(); await current.close()
  }
} catch(error) { evidence.error = String(error); throw error }
finally { await browser.close(); transport.dispose(); writeFileSync(join(directory,'comparison.json'),JSON.stringify(evidence,null,2),{flag:'wx'}) }
console.log(JSON.stringify({directory,comparisons:evidence.comparisons},null,2))
