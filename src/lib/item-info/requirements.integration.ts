import { createRequire } from 'node:module'
import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { chromium, expect as browserExpect } from '@playwright/test'
import { expect, it } from 'vitest'
import { decodeEngineInfo, decodeTypeInfo, type HostReply } from '../engine/host-contract'
import { officialName } from '../catalog/localization'
import { t } from '../i18n/keyed/messages'

const require = createRequire(import.meta.url)
const { HostTransport, hostOptions } = require('../../../desktop/host-transport.cjs')
const { registerHostIpc } = require('../../../desktop/host-ipc.cjs')
const lock = require('../../../tools/host-artifact-lock.json')

// A real stdio Host + built production UI test in headless Chromium. This does
// not replace the mandatory native Electron/preload/focus/pack acceptance gates.
it('renders actual fixed Host requiredSkills in production Item Info without native windows', async () => {
  const transport = new HostTransport(hostOptions())
  const browser = await chromium.launch({ headless: true })
  const exchanges: { method: string; params: unknown; result: unknown }[] = []
  const actualRequest = transport.request.bind(transport)
  transport.request = async (method: string, params: unknown) => {
    const result = await actualRequest(method, params)
    exchanges.push({ method, params: structuredClone(params), result: structuredClone(result) })
    return result
  }
  try {
    const info = decodeEngineInfo(await transport.request('engine.info', {}))
    expect(info).toMatchObject({ schemaVersion: lock.schemaVersion, engineVersion: lock.engineVersion,
      dataBuild: lock.dataBuild, dataSourceSha256: lock.dataSourceSha256 })
    const cases = await Promise.all([587, 2889, 94152].map(async typeId =>
      decodeTypeInfo(await transport.request('catalog.type', { typeId }))))
    expect(cases[0]!.requiredSkills).toEqual([{ skillTypeId: 3329, level: 1 }])
    expect(cases[1]!.requiredSkills.length).toBeGreaterThan(0)
    expect(cases[2]!.requiredSkills).toEqual([])
    let invoke!: (event: unknown, operation: string, params: unknown) => Promise<HostReply>
    registerHostIpc({ handle: (_channel: string, handler: typeof invoke) => { invoke = handler } }, transport, () => true)
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await page.exposeFunction('actualHostCall', (operation: string, params: unknown) => invoke({}, operation, params))
    await page.addInitScript(() => {
      localStorage.setItem('fitlab-language', 'en')
      const call = (operation: string, params = {}) => (window as unknown as {
        actualHostCall: (operation: string, params: unknown) => Promise<HostReply>
      }).actualHostCall(operation, params)
      window.fitlabEngine = {
        engineInfo: () => call('engineInfo'), evaluateFit: params => call('evaluateFit', params),
        searchCatalog: params => call('searchCatalog', params), catalogType: params => call('catalogType', params),
        catalogCharges: params => call('catalogCharges', params),
      }
    })
    const build = resolve('dist')
    expect((await readdir(resolve(build, 'assets'))).some(file => file.endsWith('.js'))).toBe(true)
    await page.route('http://real-requirements.test/**', async route => {
      const pathname = new URL(route.request().url()).pathname
      const asset = resolve(build, '.' + (pathname === '/' ? '/index.html' : pathname))
      if (!asset.startsWith(build + sep)) { await route.abort(); return }
      await route.fulfill({ path: asset })
    })
    await page.route('https://images.evetech.net/**', route => route.abort())
    const pageErrors: string[] = []
    page.on('pageerror', error => pageErrors.push(error.message))
    await page.goto('http://real-requirements.test/#library')
    await page.locator('.library-row').first().click()
    const directory = resolve('test-results', 'item-requirements-real-host')
    await mkdir(directory, { recursive: true })
    for (const sample of cases) {
      if (sample.type.typeId === 587) await page.locator('#ship').click({ button: 'right' })
      else {
        await page.locator('#search').fill(sample.type.name)
        await page.locator(`#tree [data-id="${sample.type.typeId}"]`).click({ button: 'right' })
      }
      await page.getByRole('menuitem', { name: t('en', sample.type.typeId === 587 ? 'inspector.showInfo' : 'slots.showInfo'), exact: true }).click()
      const panel = page.locator('#info-window'), pane = panel.locator('.info-requirements')
      await browserExpect(panel).toHaveAttribute('data-source', 'engine')
      await browserExpect(panel.locator('h2')).toHaveText(sample.type.name)
      await panel.getByRole('button', { name: t('en', 'itemInfo.tabRequirements'), exact: true }).click()
      await browserExpect(pane).toHaveAttribute('data-requirements-state', 'available')
      await browserExpect(pane.locator('.ship-required-skill')).toHaveCount(sample.requiredSkills.length)
      for (const skill of sample.requiredSkills) {
        const metadata = decodeTypeInfo(await transport.request('catalog.type', { typeId: skill.skillTypeId }))
        const row = pane.locator(`[data-skill-id="${skill.skillTypeId}"]`)
        await browserExpect(row).toHaveAttribute('data-required-level', String(skill.level))
        await browserExpect(row.locator('span')).toHaveText(officialName(metadata.type.names, 'en', metadata.type.name)!)
        await browserExpect(row.locator('b')).toHaveText(['0', 'I', 'II', 'III', 'IV', 'V'][skill.level]!)
      }
      if (!sample.requiredSkills.length) await browserExpect(pane).toContainText(t('en', 'itemInfo.requirementsEmpty'))
      await browserExpect(pane).toContainText(t('en', 'itemInfo.requirementsCatalogNote'))
      await page.screenshot({ path: resolve(directory, `type-${sample.type.typeId}.png`) })
      // Existing base attributes remain present with the actual supplied values.
      await panel.getByRole('button', { name: t('en', 'itemInfo.tabBase'), exact: true }).click()
      if (sample.type.typeId === 587) await browserExpect(panel.locator('[data-attribute-id="37"] td').nth(1)).toHaveText('365')
      await page.keyboard.press('Escape')
    }
    expect(pageErrors).toEqual([])
    await writeFile(resolve(directory, 'actual-host-exchanges.json'), JSON.stringify({ lock, nativeElectron: false, exchanges }, null, 2))
    console.log('Actual Host direct requirements:', cases.map(sample => ({ typeId: sample.type.typeId, requiredSkills: sample.requiredSkills })))
  } finally {
    try { await browser.close() }
    finally { transport.dispose() }
  }
}, 60000)
