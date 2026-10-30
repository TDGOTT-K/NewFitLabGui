import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import companion from '../../src/lib/catalog/equipment-names.dev.json' with { type: 'json' }
import canonical from '../../src/lib/catalog/display-fixture.json' with { type: 'json' }
import { officialName } from '../../src/lib/catalog/localization'
import type { HostNames } from '../../src/lib/catalog/metadata'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { t } from '../../src/lib/i18n/keyed/messages'
import { waitForCatalogIdle } from '../helpers/catalog-search'

const names: Readonly<Record<string,HostNames>> = companion.namesByTypeId
type Calls = Record<string,number>
declare global { interface Window { equipmentNameCalls: Calls } }

async function locale(page: Page, value: Language) {
  await page.evaluate(async value => {
    const path = '/src/lib/settings/language.svelte.ts'
    const { language } = await import(/* @vite-ignore */ path)
    language.set(value)
  }, value)
  await expect(page.locator('html')).toHaveAttribute('lang',value)
}

async function retained(page: Page) {
  await expect(page.locator('#tree')).toHaveAttribute('aria-busy','false')
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    const storage = { ...localStorage }; delete storage['fitlab-language']
    return JSON.stringify({ snapshot:workbench.snapshot(),input:workbench.input,past:workbench.past,future:workbench.future,
      selected:workbench.selectedTarget,request:workbench.equipmentRequest,filter:workbench.catalogFilter,
      evaluation:workbench.evaluation,message:workbench.message,storage,calls:window.equipmentNameCalls,
      query:(document.querySelector('#search') as HTMLInputElement).value,
      focused:document.activeElement?.outerHTML.match(/^(<[^>]+>)/)?.[0],
      tree:[...document.querySelectorAll('#tree details')].map(el => [el.getAttribute('data-path'),el.hasAttribute('open')]),
      selectedRows:[...document.querySelectorAll('#tree [aria-pressed=true]')].map(el => el.getAttribute('data-id')),
      info:document.querySelector('#info-window')?.getAttribute('style') })
  })
}

async function noOverflow(root: Locator) {
  expect(await root.evaluate(root => {
    const bounds = root.getBoundingClientRect(), failures: string[] = []
    for (const el of [root,...root.querySelectorAll('*')]) {
      if (!(el instanceof HTMLElement) || !el.checkVisibility({ checkVisibilityCSS:true }) || el.classList.contains('sr-only')) continue
      const rect = el.getBoundingClientRect(), style = getComputedStyle(el)
      if (el.clientWidth && el.scrollWidth > el.clientWidth) failures.push('scroll '+(el.id || el.className))
      if (rect.left < bounds.left || rect.right > bounds.right) failures.push('bounds '+el.className)
      if (style.textOverflow === 'ellipsis') failures.push('ellipsis '+el.className)
      if (el instanceof HTMLInputElement && el.type !== 'number') {
        const context = document.createElement('canvas').getContext('2d')!; context.font = style.font
        if (context.measureText(el.value || el.placeholder).width > el.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight)) failures.push('input '+el.id)
      }
      for (const child of el.childNodes) {
        if (child.nodeType !== Node.TEXT_NODE || !child.textContent?.trim()) continue
        if (['hidden','clip'].includes(style.overflowX)) failures.push('mask '+el.className)
        const range = document.createRange(); range.selectNodeContents(child)
        for (const text of range.getClientRects()) if (text.left < rect.left || text.right > rect.right || text.left < bounds.left || text.right > bounds.right) failures.push('text '+child.textContent)
      }
    }
    return failures
  }), 'zero horizontal overflow/clipping; no ellipsis or masks').toEqual([])
}

async function review(page: Page, info: TestInfo, state: 'fixture' | 'menu') {
  for (const selector of ['.catalog-browser','.fitting','#info-window']) {
    if (await page.locator(selector).isVisible()) await noOverflow(page.locator(selector))
  }
  // Existing declared equipment fixture/menu evidence patterns; no CI/registry change.
  const path = info.outputPath(`settings-equipment-browser-${state}.png`)
  await page.screenshot({ path }); await info.attach(state,{ path,contentType:'image/png' })
}

for (const value of Object.keys(languages) as Language[]) for (const theme of ['dark','light'] as const) {
  test(`real DEV equipment names ${value} ${theme}: exact-ID display and retained state`, async ({ page }, info) => {
    test.skip(info.project.name !== 'new','DEV equipment projection only')
    await page.addInitScript(({ value,theme }) => {
      localStorage.setItem('fitlab-language',value); localStorage.setItem('fitlab.theme',theme)
    }, { value,theme })
    await page.route('https://images.evetech.net/**',route => route.abort())
    await page.goto('/#library'); await page.locator('.library-row').first().click()
    await waitForCatalogIdle(page)
    await expect(page.locator('#count')).toHaveText(t(value,'catalog.itemCount',{ count:5085 }))
    const longest = Number(Object.entries(names).sort((a,b) => officialName(b[1],value)!.length-officialName(a[1],value)!.length)[0]![0])
    await page.evaluate(async longest => {
      const storePath = '/src/lib/workbench/store.svelte.ts', providerPath = '/src/lib/providers/client.ts'
      const { workbench } = await import(/* @vite-ignore */ storePath)
      const { providerClient } = await import(/* @vite-ignore */ providerPath)
      window.equipmentNameCalls = {}
      const count = (key: string) => { window.equipmentNameCalls[key] = (window.equipmentNameCalls[key] ?? 0)+1 }
      const client = workbench.catalogClient
      // Observe actual display adapter methods, never replace their data/results/maps.
      for (const method of ['search','type','layout','rack','charges','requirements'] as const) {
        const original = client[method].bind(client)
        client[method] = (...args: unknown[]) => { count(method); return original(...args) }
      }
      const quote = providerClient.quote.bind(providerClient)
      providerClient.quote = (...args: unknown[]) => { count('quote'); return quote(...args) }
      const evaluate = workbench.engineClient.evaluateFit.bind(workbench.engineClient)
      workbench.engineClient.evaluateFit = (...args: unknown[]) => { count('evaluate'); return evaluate(...args) }
      // Non-personal reference hull, public canonical types: presentation only, not fitting compatibility.
      workbench.fitting.input.modules = [{ rack:'high',index:0,typeId:2889,state:'online',chargeTypeId:178 }]
      workbench.fitting.drones = [{ index:0,typeId:2456,count:1,active:0 }]
      workbench.fitting.cargo = [...new Set([longest,84992,15054,15070])].map(typeId => ({ typeId,count:1 }))
    },longest)
    const search = page.locator('#search')
    await expect(page.locator('[data-fitted-type-id="2889"]')).toContainText(officialName(names[2889],value)!)
    await expect(page.locator('[data-fitted-type-id="178"]')).toContainText(officialName(names[178],value)!)
    await expect(page.locator('[data-type-id="2456"] > span')).toHaveText(officialName(names[2456],value)!)
    await expect(page.locator(`[data-type-id="${longest}"] > span`)).toHaveText(officialName(names[longest],value)!)

    for (const id of [15054,15070,20925,21410,84992,84993]) {
      await search.fill(String(id))
      await waitForCatalogIdle(page)
      const row = page.locator(`#tree [data-id="${id}"] span`)
      const expected = await page.evaluate(async item => {
        const path = '/src/lib/settings/language.svelte.ts'
        const { language } = await import(/* @vite-ignore */ path)
        return language.name(item.name,item.englishName)
      },canonical.find(item => item.typeId === id)!)
      await expect(row).toHaveText(expected)
    }
    await search.fill(String(longest))
    await waitForCatalogIdle(page)
    await expect(page.locator(`#tree [data-id="${longest}"] span`)).toHaveText(officialName(names[longest],value)!)
    await noOverflow(page.locator('.catalog-browser')); await noOverflow(page.locator('.fitting'))
    for (const alias of [...Object.values(names[178]!),officialName(names[178],'zh-TW')!]) {
      await search.fill(alias)
      await waitForCatalogIdle(page)
      await expect(page.locator('#tree [data-id="178"] span')).toHaveText(officialName(names[178],value)!)
    }
    await search.fill('178')
    await waitForCatalogIdle(page)
    const row = page.locator('#tree [data-id="178"]')
    await row.click(); await row.press('Shift+F10')
    await expect(page.locator('.catalog-menu .menu-title')).toHaveText(officialName(names[178],value)!)
    const alternate: Language = value === 'en' ? 'de' : 'en'
    const beforeMenu = await retained(page)
    await locale(page,alternate)
    await expect(page.locator('.catalog-menu .menu-title')).toHaveText(officialName(names[178],alternate)!)
    // Focus identity is independent of translated attributes/text.
    await locale(page,value); expect(await retained(page)).toBe(beforeMenu)
    await review(page,info,'menu')
    await page.getByRole('menuitem',{ name:t(value,'slots.showInfo'),exact:true }).click()
    await expect(page.locator('#info-window h2')).toHaveText(officialName(names[178],value)!)
    const beforeInfo = await retained(page)
    await locale(page,alternate)
    await expect(page.locator('#info-window h2')).toHaveText(officialName(names[178],alternate)!)
    await expect(page.locator('[data-fitted-type-id="178"]')).toContainText(officialName(names[178],alternate)!)
    await locale(page,value); expect(await retained(page)).toBe(beforeInfo)
    await review(page,info,'fixture')
    // Initial fixture presentation may evaluate; only locale-triggered extra calls are forbidden.
    expect(await page.evaluate(() => window.equipmentNameCalls)).toEqual(JSON.parse(beforeInfo).calls)
    await page.keyboard.press('Escape'); await expect(row).toBeFocused()
  })
}
