import { expect, test } from '@playwright/test'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { t } from '../../src/lib/i18n/keyed/messages'
import companion from '../../src/lib/catalog/equipment-names.dev.json' with { type: 'json' }

test('production renderer has no display catalog and reports unavailable after search/reload', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'new', 'Production GUI catalog boundary only')
  const buildRoot = resolve('dist')
  const rendererScripts = readdirSync(resolve(buildRoot, 'assets')).filter(name => name.endsWith('.js'))
  expect(rendererScripts.length).toBeGreaterThan(0)
  for (const script of rendererScripts) {
    // This equipment identity occurs in the display fixture, not the public hull library.
    expect(readFileSync(resolve(buildRoot, 'assets', script), 'utf8')).not.toContain('Carbonized Lead S')
  }
  for (const file of readdirSync(buildRoot, { recursive:true }).map(String)) {
    expect(file).not.toMatch(/equipment-names|skill-names|metadata-snapshot/)
    // Inspect every emitted regular file, including binary-named assets and lazy chunks.
    if (statSync(resolve(buildRoot,file)).isFile()) {
      const content = readFileSync(resolve(buildRoot,file),'utf8')
      for (const sentinel of [companion.sourceContentSha256,companion.equipmentIdSetSha256,companion.projectedIdSetSha256,
        'Carbonized Lead S','炭化鉛弾S','Plomb trempé S','Advanced Planetology']) expect(content).not.toContain(sentinel)
    }
  }
  const requests: string[] = []
  page.on('request',request => { if (/equipment-names|metadata-snapshot/.test(request.url())) requests.push(request.url()) })
  // Exercise the actual npm run build output without a second dev server or fixture injection.
  await page.route('http://built-gui.test/**', async route => {
    const pathname = new URL(route.request().url()).pathname
    const asset = resolve(buildRoot, '.' + (pathname === '/' ? '/index.html' : pathname))
    if (!asset.startsWith(buildRoot + sep)) { await route.abort(); return }
    await route.fulfill({ path: asset })
  })
  await page.goto('http://built-gui.test/#library')
  await page.locator('.library-row').click()
  await expect(page.locator('#count')).toHaveText('不可用')
  await expect(page.locator('#count')).toHaveAttribute('title', '目录服务未连接')
  await expect(page.locator('#tree')).toContainText('尚未接入 NewFitlab 目录服务')
  await expect(page.locator('#tree .item, #tree details')).toHaveCount(0)
  await expect(page.locator('#catalog-source')).not.toContainText('固定演示目录')
  await expect(page.locator('#slots')).toHaveAttribute('data-source', 'unavailable')
  await expect(page.locator('#slots')).toContainText(t('zh-CN', 'slots.layoutUnavailable'))
  await expect(page.locator('#slots .slot')).toHaveCount(0)
  await expect(page.locator('#fitting-source')).not.toContainText('固定视觉样例')
  await page.locator('#search').fill('碳铅弹 S')
  await expect(page.locator('#count')).toHaveText('不可用')
  await expect(page.locator('#tree .item')).toHaveCount(0)
  await page.reload()
  await expect(page.locator('#count')).toHaveText('不可用')
  await expect(page.locator('#tree .item')).toHaveCount(0)
  await expect(page.locator('#undo')).toBeDisabled()
  expect(requests).toEqual([])
})

for (const built of [false,true]) test(`injected Host wins over equipment projection (built=${built})`, async ({ page }, info) => {
  test.skip(info.project.name !== 'new','Catalog selection boundary, not remote-search proof')
  await page.addInitScript(() => {
    localStorage.setItem('fitlab-language','zh-CN')
    const ok = (result: unknown) => ({ ok:true,result })
    const type = (typeId: number) => ({ typeId,name:`Host identity ${typeId}`,groupId:83,categoryId:8,published:true,
      names:{ en:`Host official ${typeId}`,zh:`Host selected ${typeId}` },
      groupNames:{ en:'Host group' },categoryNames:{ en:'Host category' } })
    // Synthetic bridge only. Real Host acceptance is the unchanged hosted gate.
    Object.assign(window,{ fitlabEngine:{
      engineInfo:async () => ok({ schemaVersion:'fit-eval-v1',engineVersion:'injected-selection-test',dataBuild:3503375,
        dataSourceSha256:'injected-selection-test',unsupported:[],categories:[{ categoryId:8,
          groups:[{ groupId:83,name:'Host group',published:true }] }] }),
      searchCatalog:async () => ok({ offset:0,total:1,types:[type(178)] }),
      catalogType:async ({ typeId }: { typeId:number }) => ok({ type:type(typeId),groupName:'Host group',rack:null,attributes:{},requiredSkills:[] }),
      evaluateFit:async () => ({ ok:false,error:{ code:'ENGINE_UNAVAILABLE',message:'Selection test only' } }),
    } })
  })
  if (built) {
    const root = resolve('dist')
    await page.route('http://built-host-selection.test/**',async route => {
      const pathname = new URL(route.request().url()).pathname
      const asset = resolve(root,'.'+(pathname === '/' ? '/index.html' : pathname))
      if (!asset.startsWith(root+sep)) return route.abort()
      await route.fulfill({ path:asset })
    })
  }
  await page.goto(built ? 'http://built-host-selection.test/#library' : '/#library')
  await page.locator('.library-row').first().click()
  await page.locator('#search').fill('178')
  await expect(page.locator('#tree [data-id="178"] span')).toHaveText('Host selected 178')
  await expect(page.locator('#catalog-source')).not.toContainText('固定演示目录')
  await expect(page.locator('#tree')).not.toContainText('碳铅弹 S')
})
