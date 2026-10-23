import { expect, test, type Page } from '@playwright/test'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import companion from '../../src/lib/library/hull-names.dev.json' with { type: 'json' }

async function built(page: Page) {
  const root = resolve('dist')
  await page.route('http://built-library.test/**',async route => {
    const pathname = new URL(route.request().url()).pathname
    const asset = resolve(root,'.'+(pathname === '/' ? '/index.html' : pathname))
    if (!asset.startsWith(root+sep)) return route.abort()
    await route.fulfill({ path:asset })
  })
  await page.goto('http://built-library.test/#library')
}

test('production excludes every DEV hull companion edge and preserves disconnected Library behavior', async ({ page },info) => {
  test.skip(info.project.name !== 'new','Production Library boundary only')
  const root = resolve('dist')
  for (const file of readdirSync(root,{ recursive:true }).map(String)) {
    expect(file).not.toMatch(/hull-names|metadata-snapshot/)
    if (statSync(resolve(root,file)).isFile()) {
      const content = readFileSync(resolve(root,file),'utf8')
      for (const sentinel of [companion.sourceContentSha256,companion.hullIdSetSha256,companion.projectedIdSetSha256,
        'バンタム','Carbonized Lead S','Advanced Planetology']) expect(content).not.toContain(sentinel)
    }
  }
  const requests: string[] = []
  page.on('request',request => { if (/hull-names|metadata-snapshot/.test(request.url())) requests.push(request.url()) })
  await page.addInitScript(() => { localStorage.setItem('fitlab-language','ja') })
  await built(page)
  // Canonical hull English is still legitimate Library data, not an absence sentinel.
  await expect(page.locator('.library-fit-identity > small')).toContainText('Rifter')
  await page.locator('#library-search').fill('リフター')
  await expect(page.locator('.library-row')).toHaveCount(0)
  await page.locator('#library-search').fill('Rifter')
  await expect(page.locator('.library-row')).toHaveCount(1)
  await page.reload()
  await expect(page.locator('.library-fit-identity > small')).toContainText('Rifter')
  expect(requests).toEqual([])
})

for (const production of [false,true]) test(`Library Host remains authoritative over DEV hull names (production=${production})`, async ({ page },info) => {
  test.skip(info.project.name !== 'new','Synthetic Host selection boundary, not live Host acceptance')
  await page.addInitScript(() => {
    localStorage.setItem('fitlab-language','ja')
    const ok = (result: unknown) => ({ ok:true,result })
    Object.assign(window,{ fitlabEngine:{
      engineInfo:async () => ok({ schemaVersion:'fit-eval-v1',engineVersion:'selection-fixture',dataBuild:3503375,
        dataSourceSha256:'selection-fixture',unsupported:[],categories:[{ categoryId:6,
          groups:[{ groupId:25,name:'Host group',published:true }] }] }),
      searchCatalog:async () => ok({ offset:0,total:0,types:[] }),
      catalogType:async ({ typeId }: { typeId:number }) => ok({ type:{ typeId,name:`Host identity ${typeId}`,
        names:{ en:`Host selected ${typeId}` },groupNames:{ en:'Host group' },categoryNames:{ en:'Host category' },
        groupId:25,categoryId:6,published:true },
        groupName:'Host group',rack:null,attributes:{},requiredSkills:[] }),
      evaluateFit:async () => ({ ok:false,error:{ code:'ENGINE_UNAVAILABLE',message:'Selection test only' } }),
    } })
  })
  if (production) await built(page)
  else await page.goto('/#library')
  await expect(page.locator('.library-fit-identity > small')).toContainText('Host selected 587')
  const search = page.locator('#library-search')
  await search.fill('リフター')
  await expect(page.locator('.library-row')).toHaveCount(0)
  await search.fill('Host selected 587')
  await expect(page.locator('.library-row')).toHaveCount(1)
})
