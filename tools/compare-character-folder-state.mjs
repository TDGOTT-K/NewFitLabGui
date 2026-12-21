// Scoped supplemental evidence only. No old runtime/private storage or frozen-reference writes.
// node tools/compare-character-folder-state.mjs <fresh-evidence-dir> [production-dist]
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve, join, sep } from 'node:path'
import { chromium, expect } from '@playwright/test'

const destination = resolve(process.argv[2]), root = resolve(process.argv[3] ?? 'dist')
mkdirSync(dirname(destination), { recursive: true }); mkdirSync(destination)
const sources = Object.fromEntries(['character-manager.js', 'pilot-folders.js', 'style.css'].map(file =>
  [file, readFileSync(join('D:/AI/GPT6/EVE-FitLab', file), 'utf8')]))
const fingerprints = Object.fromEntries(Object.entries(sources).map(([file, text]) => [file, createHash('sha256').update(text).digest('hex')]))
assert.equal(fingerprints['character-manager.js'], '2059f59dea195a46282270e759d63c0bd9e338df821148652f77a7b6fd13d470')
assert.equal(fingerprints['pilot-folders.js'], '48293e301f5183056862c4efe4015343fc63dcd060c046b03078f7afa165b95d')
assert.equal(fingerprints['style.css'], '7c040cb835146e5310e77f4368602f3273803e70bd7421fbf04bc9ea04e1e044')
const fixture = { folders: [{ id: 'fixture-folder', name: 'Fixture Folder' }], characters: ['Alpha', 'Beta'].map((name, i) =>
  ({ id: 'fixture-' + i, name, folder: 'fixture-folder', profile: { defaultLevel: 0, levels: { 3300: 3 } } })) }
const evidence = { fingerprints, productionRoot: root, states: [],
  boundary: 'Full active old public character-manager/pilot-folders/CSS in standards-mode isolated fixture with explicit adjacent rendering stubs and synthetic read-only character API. Actual new production renderer without Host bridge; unavailable capabilities stay unavailable. Scoped collapse/search/summary styles only, not whole-roster visual or native acceptance.' }
const browser = await chromium.launch()
const folder = page => page.locator('.character-folder').filter({ has: page.locator('summary span', { hasText: 'Fixture Folder' }) })
async function state(page) {
  return folder(page).evaluate(element => {
    const fields = ['display', 'alignItems', 'gap', 'padding', 'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'color', 'backgroundColor', 'borderTopWidth', 'borderTopColor', 'overflowY']
    const style = node => Object.fromEntries(fields.map(field => [field, getComputedStyle(node)[field]]))
    const summary = element.querySelector('summary')
    return { open: element.open, summary: style(summary), icon: style(summary.querySelector('svg')),
      marker: { content: getComputedStyle(summary, '::before').content, fontSize: getComputedStyle(summary, '::before').fontSize },
      folder: { margin: getComputedStyle(element).margin },
      iconSize: { width: getComputedStyle(summary.querySelector('svg')).width, height: getComputedStyle(summary.querySelector('svg')).height } }
  })
}
try {
  for (const theme of ['dark', 'light']) {
    const old = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await old.route('http://folders-old.localhost/**', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"></head><body><header><a id="nav-library" href="#library">装配库</a></header></body></html>' }))
    await old.goto('http://folders-old.localhost/')
    const mountOld = () => old.evaluate(async ({ sources, fixture, theme }) => {
      document.body.classList.toggle('light', theme === 'light')
      const style = document.createElement('style'); style.textContent = sources['style.css']; document.head.append(style)
      if (!localStorage.getItem('fitlab-pilot-folders')) localStorage.setItem('fitlab-pilot-folders', JSON.stringify({ folders: fixture.folders, assignment: Object.fromEntries(fixture.characters.map(c => [c.id, c.folder])), order: fixture.characters.map(c => c.id), initialized: [] }))
      const folderDeps = new Function(sources['pilot-folders.js'].replaceAll('export function', 'function') + '\nreturn {readPilotFolders,writePilotFolders,onPilotFoldersChanged,initializePilotFolders,orderedPilots,reorderPilot}')()
      const pointText = Object.assign(() => '—', { note: () => 'Unavailable fixture SP', group: () => '—', value: () => null })
      const deps = { ...folderDeps, editPilotAvatar() { throw Error('Unexpected avatar') }, pilotPortrait: () => '<span>◇</span>', copyDraftAvatar() {},
        installLoadoutManager: () => ({ show() {}, hide() {} }), installSkillHover: () => ({ hide() {}, bind() {} }),
        completeSkillPrerequisites() { throw Error('Unexpected skill edit') }, skillPreset() { throw Error('Unexpected preset') },
        createSkillPointDisplay: () => pointText, skillPointNote: () => '', matchesName: (t, q) => t.name.includes(q), getLocale: () => 'zh-CN', gameNameMarkup: t => t.name }
      const script = sources['character-manager.js'].replace(/^import .*;\r?\n/gm, '').replace('export function installCharacterManager', 'function installCharacterManager')
      const install = new Function(...Object.keys(deps), script + '\nreturn installCharacterManager')(...Object.values(deps))
      window.fixtureManager = install({ api: async method => {
        if (method !== 'characters') throw Error('Unexpected old service: ' + method)
        return fixture.characters.map(c => ({ id: c.id, name: c.name, source: '自定义角色', skills: [{ skillTypeId: 3300, level: 3 }] }))
      }, catalog: [{ id: 3300, name: '射击学', kind: 'skill', path: ['射击学'] }] })
      await window.fixtureManager.show()
    }, { sources, fixture, theme })
    await mountOld()
    const current = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await current.addInitScript(({ fixture, theme }) => {
      localStorage.setItem('fitlab-language', 'zh-CN'); localStorage.setItem('fitlab.theme', theme)
      if (!localStorage.getItem('newfitlab.gui.characters.v1')) localStorage.setItem('newfitlab.gui.characters.v1', JSON.stringify(fixture))
    }, { fixture, theme })
    await current.route('https://images.evetech.net/**', route => route.abort())
    await current.route('http://folders-new.localhost/**', route => {
      const pathname = new URL(route.request().url()).pathname
      const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname))
      return file.startsWith(root + sep) ? route.fulfill({ path: file }) : route.abort()
    })
    await current.goto('http://folders-new.localhost/#characters')
    const results = {}
    for (const [label, page, key] of [['old', old, 'fitlab-pilot-folders'], ['new', current, 'newfitlab.gui.characters.v1']]) {
      const saved = () => page.evaluate(key => localStorage.getItem(key), key)
      const savedOpen = async () => JSON.parse(await saved()).folders[0].open
      await expect(folder(page)).toHaveJSProperty('open', true)
      await folder(page).locator('summary').click()
      await expect.poll(savedOpen).toBe(false)
      await page.reload(); if (label === 'old') await mountOld()
      await expect(folder(page)).toHaveJSProperty('open', false)
      await page.mouse.move(1400, 880)
      const collapsed = await state(page), beforeSearch = await saved()
      await page.screenshot({ path: join(destination, `${theme}-${label}-collapsed-reentry.png`) })
      await page.locator('#character-search').fill('Alpha')
      await expect(folder(page)).toHaveJSProperty('open', true)
      await page.mouse.move(1400, 880)
      const searched = await state(page)
      await folder(page).locator('summary').click()
      await expect(folder(page)).toHaveJSProperty('open', false)
      await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 0)))
      assert.equal(await saved(), beforeSearch)
      await page.locator('#character-search').fill('Alpha ')
      await expect(folder(page)).toHaveJSProperty('open', true)
      assert.equal(await saved(), beforeSearch)
      await page.locator('#character-search').fill('')
      await expect(folder(page)).toHaveJSProperty('open', false)
      assert.equal(await saved(), beforeSearch)
      results[label] = { collapsed, searched, saved: JSON.parse(beforeSearch) }
    }
    evidence.states.push({ theme, ...results })
    assert.deepEqual(results.new.collapsed, results.old.collapsed)
    assert.deepEqual(results.new.searched, results.old.searched)
    assert.deepEqual(results.new.saved.characters, fixture.characters)
    await old.close(); await current.close()
  }
} catch (error) { evidence.error = error.stack; throw error }
finally {
  await browser.close()
  writeFileSync(join(destination, 'comparison.json'), JSON.stringify(evidence, null, 2), { flag: 'wx' })
}
console.log('Scoped folder collapse/search/styles agree:', destination)
