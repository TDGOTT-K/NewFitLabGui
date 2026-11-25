import { expect, test, type ConsoleMessage, type Locator, type Page, type Request, type Response, type Route, type TestInfo } from '@playwright/test'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { catalogs, t, type Message } from '../../src/lib/i18n/keyed/messages'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { ALL_FIVE_NAME, NO_SKILLS_NAME, DEFAULT_FOLDER_NAME, COPY_SUFFIX, CHARACTER_KEY } from '../../src/lib/characters/model'
import skillNames from '../../src/lib/characters/skill-names.dev.json' with { type: 'json' }
import groupNames from '../../src/lib/characters/skill-group-names.dev.json' with { type: 'json' }
import type { HostNames } from '../../src/lib/catalog/metadata'
import { officialName } from '../../src/lib/catalog/localization'
import canonicalSkills from '../../src/lib/characters/display-skills.json' with { type: 'json' }

type Mode = 'normal' | 'unavailable' | 'invalid' | 'malformed' | 'throw' | 'bare' | 'hold' | 'provided' | 'name-controls' | 'group-controls' | 'group-mapless'
type LabelKey = Extract<Message, { params: Record<string, never> }>['key']
interface Controls {
  calls: Record<string, unknown[][]>
  modes: Record<string, Mode>
  releases: (() => void)[]
}
const opaque = 'Opaque {name} <b>$&'
const folderName = 'Folder {name} $&'
const clientModule = '**/src/lib/characters/adapter.ts'

// A boot failure can precede every review screenshot and even an accessibility
// error context. Retain the actual isolated page on failure; never retry boot,
// extend its assertion deadline, or turn diagnostic capture into a passing test.
async function diagnoseSetup(page: Page, setup: (record: (event: string, detail: unknown) => void) => Promise<void>) {
  const events: { at: string; event: string; detail: unknown }[] = []
  const pending = new Map<Request, string>()
  const record = (event: string, detail: unknown) => {
    if (events.length < 256) events.push({ at: new Date().toISOString(), event, detail })
  }
  const requested = (request: Request) => { pending.set(request, request.url()) }
  const finished = (request: Request) => { pending.delete(request) }
  const failed = (request: Request) => {
    record('requestfailed', { url: request.url(), failure: request.failure(), type: request.resourceType() })
    finished(request)
  }
  const responded = (response: Response) => {
    if (response.status() >= 400) record('http-error', { url: response.url(), status: response.status() })
  }
  const pageError = (error: Error) => { record('pageerror', { message: error.message, stack: error.stack }) }
  const consoleError = (message: ConsoleMessage) => {
    if (message.type() === 'error') record('console-error', { text: message.text(), location: message.location() })
  }
  page.on('request', requested); page.on('requestfinished', finished); page.on('requestfailed', failed)
  page.on('response', responded); page.on('pageerror', pageError); page.on('console', consoleError)
  try {
    await setup(record)
  } catch (error) {
    record('setup-failed', String(error))
    const info = test.info()
    let document: unknown
    try {
      document = await page.evaluate(() => ({ readyState: window.document.readyState,
        language: window.document.documentElement.lang,
        body: window.document.body?.innerHTML.slice(0, 128_000),
        viteError: window.document.querySelector('vite-error-overlay')?.shadowRoot?.textContent,
      }))
    } catch (captureError) { record('document-capture-error', String(captureError)) }
    try {
      const path = info.outputPath('characters-setup-failed.png')
      await page.screenshot({ path, timeout: 5_000 })
      await info.attach('characters-setup-failed.png', { path, contentType: 'image/png' })
    } catch (captureError) { record('screenshot-capture-error', String(captureError)) }
    try {
      await info.attach('characters-setup-failed.json', { contentType: 'application/json',
        body: Buffer.from(JSON.stringify({ at: new Date().toISOString(), url: page.url(),
          failure: String(error), events, pending: [...pending.values()], document }, null, 2)) })
    } catch (captureError) { console.error('Characters setup diagnostic attachment failed:', captureError) }
    throw error
  } finally {
    page.off('request', requested); page.off('requestfinished', finished); page.off('requestfailed', failed)
    page.off('response', responded); page.off('pageerror', pageError); page.off('console', consoleError)
  }
}

async function fetchClientModule(route: Route) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await route.fetch()
    } catch (error) {
      if (attempt === 2 || !String(error).includes('ECONNRESET')) throw error
      await new Promise(resolve => setTimeout(resolve, 100 * (attempt + 1)))
    }
  }
  throw new Error('unreachable client module fetch retry')
}

async function locale(page: Page, value: Language) {
  await page.evaluate(async value => {
    const path = '/src/lib/settings/language.svelte.ts'
    const { language } = await import(/* @vite-ignore */ path)
    language.set(value)
    const svelte = '/node_modules/svelte/src/index-client.js'
    await (await import(/* @vite-ignore */ svelte)).tick()
  }, value)
  await expect(page.locator('html')).toHaveAttribute('lang', value)
}
async function retained(page: Page) {
  return page.evaluate(() => {
    const storage = { ...localStorage }; delete storage['fitlab-language']
    const controls = (window as unknown as { characterControls?: Controls }).characterControls
    return JSON.stringify({ storage, calls: controls?.calls,
      selected: [...document.querySelectorAll('.character-person[aria-pressed="true"]')].map(el => el.getAttribute('data-id')),
      query: (document.querySelector('#skill-search') as HTMLInputElement)?.value,
      rosterQuery: (document.querySelector('#character-search') as HTMLInputElement)?.value,
      learned: (document.querySelector('#skills-learned') as HTMLInputElement)?.checked,
      open: [...document.querySelectorAll('.character-skill-group')].map(el => (el as HTMLDetailsElement).open),
      levels: [...document.querySelectorAll('.skill-level-box')].map(el => el.getAttribute('aria-pressed')),
      skills: [...document.querySelectorAll('[data-skill-type-id]')].map(el => el.getAttribute('data-skill-type-id')),
      groups: [...document.querySelectorAll('[data-skill-group]')].map(el => el.getAttribute('data-skill-group')),
      dialogValue: (document.querySelector('dialog[open] input') as HTMLInputElement)?.value,
      draft: !!document.querySelector('.character-edit-footer'),
      tab: document.querySelector('.character-tabs [aria-selected="true"]')?.id })
  })
}
async function stable(page: Page, value: Language, assertion: () => Promise<void>) {
  const before = await retained(page), alternate: Language = value === 'de' ? 'ru' : 'de'
  await locale(page, alternate); await assertion()
  expect(await retained(page)).toBe(before)
  await locale(page, value); expect(await retained(page)).toBe(before)
}
async function legacyGroups(page: Page, keys: string[]) {
  return page.evaluate(async keys => {
    const path = '/src/lib/settings/language.svelte.ts'
    const { language } = await import(/* @vite-ignore */ path)
    return Object.fromEntries(keys.map(name => [name, language.branch({ name })])) as Record<string, string>
  }, keys)
}
const groupLabel = (page: Page, key: string) => page.locator('[data-skill-group="' + key + '"] > summary > span').first()
async function noOverflow(root: Locator) {
  expect(await root.evaluate(root => {
    const bounds = root.getBoundingClientRect(), failures: string[] = []
    for (const element of [root, ...root.querySelectorAll('*')]) {
      if (!(element instanceof HTMLElement) || !element.checkVisibility({ checkVisibilityCSS: true })) continue
      const rect = element.getBoundingClientRect(), style = getComputedStyle(element)
      if (element.clientWidth && element.scrollWidth > element.clientWidth) failures.push('scroll: ' + (element.id || element.className))
      if (rect.left < bounds.left || rect.right > bounds.right) failures.push('bounds: ' + (element.id || element.className))
      if (style.textOverflow === 'ellipsis' || style.webkitLineClamp !== 'none') failures.push('clamp: ' + element.className)
      if (element instanceof HTMLInputElement && element.type !== 'checkbox') {
        const context = document.createElement('canvas').getContext('2d')!; context.font = style.font
        const width = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
        if (context.measureText(element.value || element.placeholder).width > width) failures.push('input: ' + element.getAttribute('aria-label'))
      }
      for (const child of element.childNodes) {
        if (child.nodeType !== Node.TEXT_NODE || !child.textContent?.trim()) continue
        if (['hidden', 'clip'].includes(style.overflowX) || ['hidden', 'clip'].includes(style.overflowY)) failures.push('mask: ' + element.className)
        const range = document.createRange(); range.selectNodeContents(child)
        for (const text of range.getClientRects()) {
          if (text.left < rect.left || text.right > rect.right || text.left < bounds.left || text.right > bounds.right) failures.push('text: ' + child.textContent)
        }
      }
    }
    return failures
  }), 'strict zero horizontal text/control overflow; no clipping, ellipsis or masking').toEqual([])
}
async function review(page: Page, info: TestInfo, value: Language, theme: string, state: string) {
  const root = page.locator('#characters-page')
  await noOverflow(root)
  for (const overlay of [page.locator('.character-context-menu'), page.locator('dialog[open]')]) {
    if (await overlay.isVisible()) await noOverflow(overlay)
  }
  const scrollers = page.locator('#character-list:visible, #character-skills:visible, .character-context-menu:visible, dialog[open]')
  await scrollers.evaluateAll(elements => elements.forEach(el => { el.scrollTop = 0 }))
  let position = 0
  const capture = async () => {
    const name = 'settings-characters-' + value + '-' + theme + '-' + state + '-' + position++ + '.png'
    const path = info.outputPath(name)
    await page.screenshot({ path }); await info.attach(name, { path, contentType: 'image/png' })
  }
  await capture()
  // Retain every needed vertical position, with overlap; no screenshot is filtered out.
  if (!await page.locator('dialog[open]').isVisible()) {
    for (const scroller of await scrollers.all()) {
      const size = await scroller.evaluate(el => ({ height: el.clientHeight, max: el.scrollHeight - el.clientHeight }))
      for (let offset = Math.min(size.height, size.max); offset > 0; offset = Math.min(offset + size.height, size.max)) {
        await scroller.evaluate((el, top) => { el.scrollTop = top }, offset)
        await capture()
        if (offset === size.max) break
      }
      await scroller.evaluate(el => { el.scrollTop = 0 })
    }
  }
}
async function setup(page: Page, value: Language, theme: string, catalogMode: Mode = 'normal') {
  await diagnoseSetup(page, record => initialize(page, value, theme, catalogMode, record))
}
async function initialize(page: Page, value: Language, theme: string, catalogMode: Mode,
  record: (event: string, detail: unknown) => void) {
  await page.addInitScript(({ value, theme, catalogMode }) => {
    localStorage.setItem('fitlab-language', value); localStorage.setItem('fitlab.theme', theme)
    const controls: Controls = { calls: {}, modes: { catalog: catalogMode }, releases: [] }
    Object.assign(window, { characterControls: controls })
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function(key, value) {
      if (key === 'newfitlab.gui.characters.v1') (controls.calls.write ??= []).push([key, value])
      original.call(this, key, value)
    }
  }, { value, theme, catalogMode })
  await page.route(clientModule, async route => {
    record('adapter-fetch-start', { url: route.request().url() })
    const response = await fetchClientModule(route)
    record('adapter-fetch-response', { url: response.url(), status: response.status() })
    await route.fulfill({ response, body: await response.text() + `
const controls = window.characterControls;
for (const method of ['catalog','select','preset','points']) {
  const original = defaultCharacterSkillClient[method].bind(defaultCharacterSkillClient);
  defaultCharacterSkillClient[method] = async (...args) => {
    (controls.calls[method] ??= []).push(structuredClone(args));
    const mode = controls.modes[method] ?? 'normal';
    if (mode === 'throw') throw new Error('opaque PRIVATE error, never display');
    if (mode === 'malformed') return {status:'available',value:null};
    if (mode === 'hold') return new Promise(resolve => controls.releases.push(() => method === 'points' ? resolve({status:'available',value:123456}) : original(...args).then(resolve)));
    if (mode === 'provided') return {status:'available',value:args[1] ? 456 : 123456};
    if (mode === 'unavailable') return {status:'unavailable',reason:SKILLS_UNAVAILABLE};
    if (mode === 'invalid') return {status:'available',value:{profile:{defaultLevel:6,levels:{}}}};
    const result = await original(...args);
    // Synthetic edge cases only; the ordinary shell tests consume the real DEV projection.
    if (method === 'catalog' && mode === 'name-controls' && result.status === 'available') {
      result.value.items = result.value.items.map(item => {
        if (item.typeId === 2406) return {...item, names:{en:item.englishName, ja:''}};
        if (item.typeId === 2495) { const {names, ...mapless} = item; return mapless; }
        return item;
      });
    }
    if (method === 'catalog' && mode === 'group-mapless' && result.status === 'available') delete result.value.groupNames;
    if (method === 'catalog' && mode === 'group-controls' && result.status === 'available') {
      result.value.groupNames = {...result.value.groupNames, '行星管理':{en:'Planet Management',ja:''}};
      delete result.value.groupNames['工程学'];
    }
    if (mode === 'bare' && result.status === 'available') delete result.value.notice;
    return result;
  };
}
` })
  })
  await page.goto('/#characters')
  await expect(page.locator('#character-skill-count')).toHaveText(t(value, 'characters.learnedCount', { count: 0 }))
}
async function mode(page: Page, method: string, value: Mode) {
  await page.evaluate(({ method, value }) => {
    (window as unknown as { characterControls: Controls }).characterControls.modes[method] = value
  }, { method, value })
}
async function rootMenu(page: Page) { await page.locator('#character-add').click() }
async function characterMenu(page: Page, id: string) { await page.locator('[data-id="' + id + '"]').click({ button: 'right' }) }
async function action(page: Page, value: Language, key: LabelKey) {
  await page.getByRole('menuitem', { name: t(value, key), exact: true }).click()
}
async function button(page: Page, value: Language, key: LabelKey) {
  await page.getByRole('button', { name: t(value, key), exact: true }).click()
}
async function newCharacter(page: Page, value: Language) {
  await rootMenu(page); await action(page, value, 'characters.newCustom')
  await page.locator('.character-action-dialog input').fill(opaque); await page.locator('.character-action-dialog button[type=submit]').click()
}
async function clipboard(page: Page, type: 'copy' | 'paste', text = '') {
  return page.locator('#character-list').evaluate((el, { type, text }) => {
    const data = new DataTransfer(); if (text) data.setData('text/plain', text)
    el.dispatchEvent(new ClipboardEvent(type, { bubbles: true, cancelable: true, clipboardData: data }))
    return data.getData('text/plain')
  }, { type, text })
}

for (const value of Object.keys(languages) as Language[]) for (const theme of ['dark', 'light']) {
  test('Characters official group presentation ' + value + ' ' + theme, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Characters localization')
    // Ordinary mode consumes the actual default adapter/committed projection, not synthetic maps.
    await setup(page, value, theme)
    await page.locator('[data-id=all5]').click()
    const sorted = canonicalSkills.slice().sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
    const keys = [...new Set(sorted.map(skill => skill.group))]
    const rawKeys = [...new Set(canonicalSkills.map(skill => skill.group))]
    const pointMembers = () => page.evaluate(() =>
      ((window as unknown as { characterControls: Controls }).characterControls.calls.points ?? [])
        .filter(args => (args[0] as { defaultLevel: number }).defaultLevel === 5 && Array.isArray(args[1])).map(args => args[1]))
    await expect.poll(pointMembers).toEqual(rawKeys.map(key => canonicalSkills.filter(skill => skill.group === key).map(skill => skill.typeId)))
    expect(await page.locator('[data-skill-group]').evaluateAll(elements => elements.map(el => el.getAttribute('data-skill-group')))).toEqual(keys)
    expect(await page.locator('[data-skill-type-id]').evaluateAll(elements => elements.map(el => Number(el.getAttribute('data-skill-type-id')))))
      .toEqual(keys.flatMap(key => sorted.filter(skill => skill.group === key).map(skill => skill.typeId)))
    const maps: Readonly<Record<string, HostNames>> = groupNames.namesByBucket
    const assertLabels = async (selected: Language) => {
      const legacy = await legacyGroups(page, keys)
      for (const key of keys) await expect(groupLabel(page, key)).toHaveText(maps[key] ? officialName(maps[key], selected)! : legacy[key]!)
      await noOverflow(page.locator('#characters-page'))
    }
    await assertLabels(value)
    await page.locator('[data-skill-group="行星管理"] > summary').click()
    await expect(page.locator('[data-skill-group="行星管理"]')).toHaveAttribute('open')
    await stable(page, value, () => assertLabels(value === 'de' ? 'ru' : 'de'))
    const beforeFilterCalls = await page.evaluate(() => JSON.stringify((window as unknown as { characterControls: Controls }).characterControls.calls))
    await page.locator('#skill-search').fill('62453')
    await expect(page.locator('[data-skill-group]')).toHaveCount(1)
    await expect(page.locator('[data-skill-group]')).toHaveAttribute('data-skill-group', '资源处理')
    await expect(page.locator('[data-skill-type-id]')).toHaveAttribute('data-skill-type-id', '62453')
    await expect(groupLabel(page, '资源处理')).toHaveText((await legacyGroups(page, ['资源处理']))['资源处理']!)
    await stable(page, value, async () => {
      await expect(groupLabel(page, '资源处理')).toHaveText((await legacyGroups(page, ['资源处理']))['资源处理']!)
      await noOverflow(page.locator('#characters-page'))
    })
    const fleet = canonicalSkills.find(skill => skill.group === '舰队支援理论')!
    await page.locator('#skill-search').fill(String(fleet.typeId))
    await expect(page.locator('[data-skill-group]')).toHaveCount(1)
    await expect(groupLabel(page, '舰队支援理论')).toHaveText((await legacyGroups(page, ['舰队支援理论']))['舰队支援理论']!)
    await page.locator('#skill-search').fill('')
    await expect(page.locator('[data-skill-group="行星管理"]')).toHaveAttribute('open')
    expect(await page.evaluate(() => JSON.stringify((window as unknown as { characterControls: Controls }).characterControls.calls))).toBe(beforeFilterCalls)
    await expect(page.locator('#character-skill-points strong')).toHaveText('—')
    expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBeNull()
  })

  for (const control of ['group-controls', 'group-mapless'] as const) test('Characters optional ' + control + ' ' + value + ' ' + theme, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Characters localization')
    await setup(page, value, theme, control)
    await page.locator('[data-id=all5]').click()
    const keys = [...new Set(canonicalSkills.map(skill => skill.group))]
    const assertLabels = async (selected: Language) => {
      const legacy = await legacyGroups(page, keys)
      for (const key of keys) {
        const maps: Readonly<Record<string, HostNames>> = groupNames.namesByBucket
        const map = control === 'group-mapless' || key === '工程学' ? undefined
          : key === '行星管理' ? { en: 'Planet Management', ja: '' } : maps[key]
        await expect(groupLabel(page, key)).toHaveText(map ? officialName(map, selected)! : legacy[key]!)
      }
      await noOverflow(page.locator('#characters-page'))
    }
    await assertLabels(value)
    await stable(page, value, () => assertLabels(value === 'de' ? 'ru' : 'de'))
  })

  test('Characters official type-name controls ' + value + ' ' + theme, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Characters localization')
    await setup(page, value, theme, 'name-controls')
    await page.locator('[data-id=all5]').click()
    await expect(page.locator('#character-skill-count')).toHaveText(t(value, 'characters.learnedCount', { count: 505 }))
    const sorted = canonicalSkills.slice().sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
    const groups = [...new Set(sorted.map(skill => skill.group))]
    expect(await page.locator('[data-skill-group]').evaluateAll(elements => elements.map(el => el.getAttribute('data-skill-group')))).toEqual(groups)
    expect(await page.locator('[data-skill-type-id]').evaluateAll(elements => elements.map(el => Number(el.getAttribute('data-skill-type-id')))))
      .toEqual(groups.flatMap(group => sorted.filter(skill => skill.group === group).map(skill => skill.typeId)))
    const first = skillNames.namesByTypeId['2403']
    for (const alias of [...Object.values(first), officialName(first, 'zh-TW')!]) {
      await page.locator('#skill-search').fill(alias)
      await expect(page.locator('.character-skill-info')).toHaveText(officialName(first, value)!)
    }
    await page.locator('#skill-search').fill('2403')
    await noOverflow(page.locator('#characters-page'))
    await stable(page, value, async () => {
      await expect(page.locator('.character-skill-info')).toHaveText(officialName(first, value === 'de' ? 'ru' : 'de')!)
    })
    await page.locator('#skill-search').fill('2406')
    await expect(page.locator('.character-skill-info')).toHaveText(value === 'ja' ? '' : 'Planetology')
    // Missing source ja must not leak back in through the legacy raw-name term table.
    await page.locator('#skill-search').fill(skillNames.namesByTypeId['2406'].ja)
    await expect(page.locator('[data-skill-type-id="2406"]')).toHaveCount(0)
    await page.locator('#skill-search').fill('2495')
    const legacy = await page.evaluate(async () => {
      const path = '/src/lib/settings/language.svelte.ts'
      const { language } = await import(/* @vite-ignore */ path)
      return language.name('行星统筹管理学', 'Interplanetary Consolidation')
    })
    await expect(page.locator('.character-skill-info')).toHaveText(legacy)
    await page.locator('#skill-search').fill('no-such-skill')
    await expect(page.locator('.character-skill-info')).toHaveCount(0)
    expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBeNull()
    await expect(page.locator('#character-skill-points strong')).toHaveText('—')
  })

  test('Characters shell ' + value + ' ' + theme, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Characters localization')
    await setup(page, value, theme)
    const copy = catalogs[value], shot = (state: string) => review(page, info, value, theme, state)
    await expect(page.locator('.character-heading h1')).toHaveText(copy['shell.characters'])
    await expect(page.locator('#character-skills')).toHaveText(copy['characters.empty'])
    await shot('none')
    expect(JSON.parse(await clipboard(page, 'copy'))).toEqual({ format: 'newfitlab-gui-character', version: 1, name: NO_SKILLS_NAME, profile: { defaultLevel: 0, levels: {} } })
    await page.locator('[data-id=all5]').click()
    await expect(page.locator('#character-skill-count')).toHaveText(t(value, 'characters.learnedCount', { count: 505 }))
    await expect(page.locator('#character-skill-points strong')).toHaveText('—')
    await shot('all-five')
    await page.locator('.character-skill-group summary').first().click()
    await shot('expanded')
    await stable(page, value, async () => { await expect(page.locator('.character-heading h1')).toHaveText(catalogs[value === 'de' ? 'ru' : 'de']['shell.characters']) })
    await page.locator('#skill-search').fill('Gunnery')
    await expect(page.locator('.character-skill-info')).toHaveCount(1)
    await expect(page.locator('.character-skill-info')).toHaveText(officialName(skillNames.namesByTypeId['3300'], value)!)
    await expect(page.locator('.skill-level-box')).toHaveCount(5)
    await shot('search')
    const beforeSkillInfo = await retained(page)
    await page.locator('.character-skill-info').click()
    const skillDetails = page.locator('#character-skill-details')
    await expect(skillDetails).toBeVisible()
    await expect(skillDetails.locator('#character-skill-details-title')).toHaveText(officialName(skillNames.namesByTypeId['3300'], value)!)
    await expect(skillDetails).toContainText(copy['characters.infoUnavailable'])
    await expect(skillDetails).toContainText(copy['characters.skillDetailsNote'])
    await expect(skillDetails.getByRole('button', { name: copy['characters.closeSkillDetails'] })).toBeFocused()
    await stable(page, value, async () => { await expect(skillDetails).toContainText(catalogs[value === 'de' ? 'ru' : 'de']['characters.infoUnavailable']) })
    await shot('skill-info')
    await page.keyboard.press('Escape')
    await expect(skillDetails).not.toBeVisible()
    await expect(page.locator('.character-skill-info')).toBeFocused()
    expect(await retained(page)).toBe(beforeSkillInfo)
    await page.locator('#character-avatar').click(); await shot('avatar')
    await stable(page, value, async () => {
      await expect(page.locator('.pilot-avatar-dialog .avatar-note')).toHaveText(catalogs[value === 'de' ? 'ru' : 'de']['characters.avatarNotice'])
      await expect(page.locator('#avatar-picker-title')).toHaveText(catalogs[value === 'de' ? 'ru' : 'de']['avatars.title'])
      await expect(page.locator('.avatar-actions button').last()).toHaveText(catalogs[value === 'de' ? 'ru' : 'de']['avatars.restoreDefault'])
    })
    await page.locator('.pilot-avatar-dialog .flow-head button').click()
    await expect(page.locator('#character-avatar')).toBeFocused()
    await page.locator('#skill-search').fill('no-such-skill'); await shot('empty')
    await page.locator('[data-id=none]').click()
    await page.locator('#skills-learned').uncheck(); await shot('filter')
    await page.locator('#skill-search').fill('Gunnery')
    await page.locator('#skills-learned').check(); await expect(page.locator('.character-skill-info')).toHaveCount(1)
    await expect(page.locator('.skill-level-box[aria-pressed=true]')).toHaveCount(0)
    const beforeFolderSearch = await retained(page), alternate: Language = value === 'de' ? 'ru' : 'de'
    for (const searchLocale of [value, alternate, value]) {
      await locale(page, searchLocale)
      await page.locator('#character-search').fill(catalogs[searchLocale]['characters.defaultFolder'])
      await expect(page.locator('.character-person')).toHaveCount(2)
      await expect(page.locator('.character-folder summary span')).toHaveText(catalogs[searchLocale]['characters.defaultFolder'])
      await page.locator('#character-search').fill(DEFAULT_FOLDER_NAME)
      await expect(page.locator('.character-person')).toHaveCount(2)
    }
    await page.locator('#character-search').fill('')
    expect(await retained(page)).toBe(beforeFolderSearch)
    await page.locator('#character-search').fill(copy['characters.allFive'])
    await expect(page.locator('.character-person')).toHaveCount(1); await shot('roster-search')
    await page.locator('#character-search').fill(ALL_FIVE_NAME); await expect(page.locator('.character-person')).toHaveCount(1)
    await page.locator('#character-search').fill('')
    await page.locator('#plans-tab').click(); await shot('plans')
    await stable(page, value, async () => { await expect(page.locator('#plans-panel')).toContainText(catalogs[value === 'de' ? 'ru' : 'de']['characters.plansUnavailable']) })
    await page.locator('#skills-tab').click()
    await rootMenu(page); await action(page, value, 'characters.import')
    await expect(page.locator('#character-status')).toHaveText(copy['accounts.hostUnavailable']); await shot('import')
    await stable(page, value, async () => { await expect(page.locator('#character-status')).toHaveText(catalogs[value === 'de' ? 'ru' : 'de']['accounts.hostUnavailable']) })
    expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBeNull()
  })

  test('Characters dialogs ' + value + ' ' + theme, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Characters localization')
    await setup(page, value, theme)
    const shot = (state: string) => review(page, info, value, theme, state)
    await rootMenu(page); await shot('root-menu')
    await action(page, value, 'characters.newCustom'); await shot('new-dialog')
    await expect(page.locator('.character-action-dialog .flow-body > p')).toHaveText(catalogs[value]['characters.name'])
    await page.locator('.character-action-dialog input').fill(opaque)
    await stable(page, value, async () => { await expect(page.locator('.character-action-dialog .flow-head b')).toHaveText(catalogs[value === 'de' ? 'ru' : 'de']['characters.newTitle']) })
    await page.locator('.character-action-dialog input').press('Escape'); await expect(page.locator('.character-action-dialog')).not.toBeVisible()
    await characterMenu(page, 'all5'); await shot('builtin-menu')
    await expect(page.getByRole('menuitem', { name: catalogs[value]['characters.edit'], exact: true })).toBeDisabled()
    await action(page, value, 'characters.copyAction')
    await expect(page.locator('.character-action-dialog .flow-body > p')).toHaveText(catalogs[value]['characters.copyName'])
    await stable(page, value, async () => { await expect(page.locator('.character-action-dialog .flow-body > p')).toHaveText(catalogs[value === 'de' ? 'ru' : 'de']['characters.copyName']) })
    await expect(page.locator('.character-action-dialog input')).toHaveValue(ALL_FIVE_NAME + COPY_SUFFIX)
    await shot('copy-dialog'); await page.locator('.character-action-dialog input').press('Escape')
    await newCharacter(page, value); await shot('custom-edit')
    await page.locator('#skill-presets button').last().click(); await shot('preset')
    await expect(page.locator('#character-status')).toHaveText(catalogs[value]['characters.mockNotice'])
    await button(page, value, 'characters.clear'); await shot('clear')
    await page.locator('#skill-search').fill('Gunnery'); await page.locator('.skill-level-box').nth(2).click()
    await stable(page, value, async () => { await expect(page.locator('#character-status')).toHaveText(catalogs[value === 'de' ? 'ru' : 'de']['characters.mockNotice']) })
    await page.locator('#character-save').click(); await shot('saved')
    const id = await page.locator('.character-person').last().getAttribute('data-id')
    expect(id).toBeTruthy()
    await characterMenu(page, id!); await shot('custom-menu')
    await action(page, value, 'characters.rename'); await shot('rename-dialog')
    await expect(page.locator('.character-action-dialog .flow-body > p')).toHaveText(catalogs[value]['characters.name'])
    await page.locator('.character-action-dialog input').fill(opaque + ' renamed'); await page.locator('.character-action-dialog button[type=submit]').click(); await shot('renamed')
    await rootMenu(page); await action(page, value, 'characters.newFolder'); await shot('folder-new-dialog')
    await expect(page.locator('.character-action-dialog .flow-body > p')).toHaveText(catalogs[value]['characters.folderName'])
    await page.locator('.character-action-dialog input').fill(folderName); await page.locator('.character-action-dialog button[type=submit]').click()
    await characterMenu(page, id!); await page.getByRole('menuitem', { name: t(value, 'characters.moveFolder', { name: folderName }), exact: true }).click()
    await button(page, value, 'characters.renameFolder'); await shot('folder-rename-dialog')
    await expect(page.locator('.character-action-dialog .flow-body > p')).toHaveText(catalogs[value]['characters.folderName'])
    await page.locator('.character-action-dialog input').press('Escape')
    await button(page, value, 'characters.deleteFolder'); await shot('folder-delete-dialog')
    await page.locator('.character-action-dialog button[type=submit]').click()
    await characterMenu(page, id!); await action(page, value, 'characters.edit')
    await page.locator('#skill-search').fill('Gunnery'); await page.locator('.skill-level-box').nth(3).click()
    await page.locator('#plans-tab').click(); await shot('discard-dialog')
    await button(page, value, 'workbenchTitle.cancel'); await expect(page.locator('.character-edit-footer')).toContainText(opaque)
    await page.locator('#plans-tab').click(); await button(page, value, 'characters.discard')
    await page.locator('#skills-tab').click()
    await page.locator('[data-id=all5]').click()
    const payload = await clipboard(page, 'copy')
    expect(JSON.parse(payload)).toEqual({ format: 'newfitlab-gui-character', version: 1, name: ALL_FIVE_NAME, profile: { defaultLevel: 5, levels: {} } })
    await shot('copied')
    await clipboard(page, 'paste', payload)
    await expect(page.locator('#character-status')).toHaveText(t(value, 'characters.pasted', { name: ALL_FIVE_NAME + COPY_SUFFIX }))
    await expect(page.locator('.character-edit-footer')).toHaveCount(0)
    // Keep the required evidence slot name; it now captures the acknowledged saved-paste lifecycle.
    await shot('paste-ready')
    await page.reload()
    const saved = JSON.parse((await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY))!)
    expect(saved.characters.find((c: { id: string }) => c.id === id)).toMatchObject({ name: opaque + ' renamed', folder: '', profile: { defaultLevel: 0, levels: { 3300: 3 } } })
    await characterMenu(page, id!); await action(page, value, 'characters.delete'); await shot('delete-dialog')
    await stable(page, value, async () => { await expect(page.locator('.character-action-dialog .flow-body p')).toContainText(opaque + ' renamed') })
    await page.locator('.character-action-dialog button[type=submit]').click(); await shot('deleted')
  })

  test('Characters diagnostics ' + value + ' ' + theme, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Characters localization')
    await setup(page, value, theme)
    const shot = (state: string) => review(page, info, value, theme, state)
    const status = async (key: LabelKey) => {
      await expect(page.locator('#character-status')).toHaveText(t(value, key))
      await stable(page, value, async () => { await expect(page.locator('#character-status')).toHaveText(t(value === 'de' ? 'ru' : 'de', key)) })
    }
    await clipboard(page, 'paste', 'bad json'); await status('characters.clipboardEmpty'); await shot('clipboard-empty')
    await clipboard(page, 'paste', '{"format":"newfitlab-gui-character","version":1,"name":"invalid","profile":{"defaultLevel":6,"levels":{}}}')
    await status('characters.clipboardInvalid'); await shot('clipboard-invalid')
    await newCharacter(page, value); await page.locator('#skill-search').fill('Gunnery')
    for (const [method, prefix] of [['select', 'selection'], ['preset', 'preset']]) {
      for (const [valueMode, suffix, key] of [
        ['unavailable', 'unavailable', 'characters.skillsUnavailable'],
        ['invalid', 'invalid', method === 'select' ? 'characters.invalidSelection' : 'characters.invalidPreset'],
        ['throw', 'failed', method === 'select' ? 'characters.selectionFailed' : 'characters.presetFailed'],
      ] as const) {
        await mode(page, method!, valueMode)
        if (method === 'select') await page.locator('.skill-level-box').nth(2).click()
        else await page.locator('#skill-presets button').last().click()
        await status(key); await expect(page.locator('.skill-level-box[aria-pressed=true]')).toHaveCount(0)
        await shot(prefix + '-' + suffix)
      }
      await mode(page, method!, 'malformed')
      if (method === 'select') await page.locator('.skill-level-box').nth(2).click()
      else await page.locator('#skill-presets button').last().click()
      await status(method === 'select' ? 'characters.selectionFailed' : 'characters.presetFailed')
      await expect(page.locator('.skill-level-box[aria-pressed=true]')).toHaveCount(0)
      await mode(page, method!, 'bare')
    }
    await mode(page, 'select', 'hold')
    await page.locator('.skill-level-box').nth(2).click()
    await expect(page.locator('#character-save')).toBeDisabled()
    const pending = await retained(page)
    await page.locator('.skill-level-box').nth(3).dispatchEvent('click')
    await page.locator('#plans-tab').click()
    expect(await retained(page)).toBe(pending)
    await stable(page, value, async () => { await expect(page.locator('#character-save')).toBeDisabled() })
    await page.evaluate(() => (window as unknown as { characterControls: Controls }).characterControls.releases.splice(0).forEach(release => release()))
    await expect(page.locator('#character-save')).toBeEnabled()
    await button(page, value, 'characters.clear')
    await mode(page, 'select', 'bare')
    await page.locator('.skill-level-box').nth(2).click(); await status('characters.unsaved'); await shot('unsaved')
    await page.evaluate(characterKey => {
      const storage = localStorage, set = Storage.prototype.setItem
      Storage.prototype.setItem = function(key, value) {
        if (this === storage && key === characterKey) throw new DOMException('synthetic library quota', 'QuotaExceededError')
        return set.call(this, key, value)
      }
    }, CHARACTER_KEY)
    await page.locator('#character-save').click(); await status('characters.storageFailed'); await shot('storage-failed')
    await expect(page.locator('.character-edit-footer')).toContainText(opaque)
    await page.locator('#plans-tab').click(); await button(page, value, 'characters.discard'); await page.locator('#skills-tab').click()
    await mode(page, 'points', 'hold'); await page.locator('[data-id=all5]').click()
    await expect.poll(() => page.evaluate(() => (window as unknown as { characterControls: Controls }).characterControls.releases.length)).toBeGreaterThan(0)
    await mode(page, 'points', 'normal'); await page.locator('[data-id=none]').click()
    await page.evaluate(() => (window as unknown as { characterControls: Controls }).characterControls.releases.splice(0).forEach(release => release()))
    await expect(page.locator('#character-skill-points strong')).toHaveText('—')
    await mode(page, 'points', 'provided'); await page.locator('[data-id=all5]').click()
    await expect(page.locator('#character-skill-points strong')).toHaveText(new Intl.NumberFormat(value).format(123456))
    await shot('provided-points')
    await stable(page, value, async () => { await expect(page.locator('#character-skill-points strong')).toHaveText(new Intl.NumberFormat(value === 'de' ? 'ru' : 'de').format(123456)) })
  })

  for (const failure of ['unavailable', 'throw'] as const) test('Characters catalog ' + failure + ' ' + value + ' ' + theme, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Characters localization')
    await setup(page, value, theme, failure)
    const key = failure === 'throw' ? 'characters.catalogFailed' : 'characters.skillsUnavailable'
    await expect(page.locator('#character-skills')).toHaveText(catalogs[value][key])
    await review(page, info, value, theme, failure === 'throw' ? 'catalog-failed' : 'catalog-unavailable')
    await stable(page, value, async () => { await expect(page.locator('#character-skills')).toHaveText(catalogs[value === 'de' ? 'ru' : 'de'][key]) })
  })

  test('Characters production ' + value + ' ' + theme, async ({ page }, info) => {
    test.skip(info.project.name !== 'new', 'Characters localization')
    await page.addInitScript(({ value, theme }) => {
      localStorage.setItem('fitlab-language', value); localStorage.setItem('fitlab.theme', theme)
    }, { value, theme })
    const root = resolve('dist'), requests: string[] = []
    for (const file of readdirSync(resolve(root, 'assets')).filter(file => file.endsWith('.js'))) {
      expect(readFileSync(resolve(root, 'assets', file), 'utf8')).not.toContain('Advanced Planetology')
    }
    for (const file of readdirSync(root, { recursive: true }).map(String)) {
      expect(file).not.toMatch(/skill-(?:group-)?names|metadata-snapshot/)
      if (/\.(?:js|json|map)$/.test(file)) {
        const content = readFileSync(resolve(root, file), 'utf8')
        expect(content).not.toContain(skillNames.sourceContentSha256)
        expect(content).not.toContain(skillNames.skillIdSetSha256)
        expect(content).not.toContain(groupNames.canonicalSkillsSha256)
        expect(content).not.toContain(JSON.stringify(groupNames.namesByBucket))
        expect(content).not.toContain('Спецкурс планетологии')
      }
    }
    page.on('request', request => { if (new URL(request.url()).origin !== 'http://built-characters.test') requests.push(request.url()) })
    await page.route('http://built-characters.test/**', async route => {
      const path = new URL(route.request().url()).pathname, file = resolve(root, '.' + (path === '/' ? '/index.html' : path))
      if (!file.startsWith(root + sep)) return route.abort()
      await route.fulfill({ path: file })
    })
    await page.goto('http://built-characters.test/#characters')
    await page.locator('[data-id=all5]').click()
    await expect(page.locator('#character-skill-count')).toHaveText(t(value, 'characters.learnedUnknown'))
    await expect(page.locator('#character-skills')).toHaveText(catalogs[value]['characters.skillsUnavailable'])
    await expect(page.locator('#character-skill-points strong')).toHaveText('—')
    await review(page, info, value, theme, 'production-unavailable')
    await rootMenu(page); await action(page, value, 'characters.import')
    await expect(page.locator('#character-status')).toHaveText(catalogs[value]['accounts.hostUnavailable'])
    await review(page, info, value, theme, 'production-import')
    await page.locator('#plans-tab').click()
    await expect(page.locator('#plans-panel')).toContainText(catalogs[value]['characters.plansUnavailable'])
    expect(requests).toEqual([])
    expect(await page.evaluate(key => localStorage.getItem(key), CHARACTER_KEY)).toBeNull()
  })
}
