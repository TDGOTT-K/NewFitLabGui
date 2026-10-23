import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import companion from '../lib/catalog/equipment-names.dev.json'
import canonical from '../lib/catalog/display-fixture.json'
import { DisplayCatalogAdapter } from '../lib/catalog/adapter'
import type { CatalogItem } from '../lib/catalog/types'
import type { HostNames } from '../lib/catalog/metadata'
import { buildCatalogTree } from '../lib/catalog/tree'
import { matchesOfficialName, officialName } from '../lib/catalog/localization'
import { gameName, matchesName } from '../lib/i18n/translator'
import terms from '../lib/i18n/locales/game-terms.json'
import { languages, type Language } from '../lib/i18n/languages'
import { toTraditional } from '../lib/i18n/vendor/opencc.js'

const path = (value: string) => fileURLToPath(new URL(value, import.meta.url))
const generator = path('../../tools/catalog/generate-equipment-names.mjs')
const snapshotPath = path('../../tools/catalog/metadata-snapshot.json')
const canonicalPath = path('../lib/catalog/display-fixture.json')
const companionPath = path('../lib/catalog/equipment-names.dev.json')
const run = (...args: string[]) => execFileSync(process.execPath, [generator, ...args], { encoding: 'utf8', stdio: 'pipe' })
const lf = (value: string) => value.replace(/\r\n/g, '\n')
const digest = (ids: number[], sort = true) => createHash('sha256').update(`${JSON.stringify(sort ? [...ids].sort((a,b) => a-b) : ids)}\n`).digest('hex')
const excluded = [4403,15054,19660,20925,21410,28668,37479,84992,84993]
const namesById: Readonly<Record<string, HostNames>> = companion.namesByTypeId
const locales = ['en','zh','ja','de','ru','fr'] as const
const withoutNames = ({ names: _names, ...item }: CatalogItem) => item
const client = new DisplayCatalogAdapter()

describe('DEV equipment names exact bounded projection', () => {
  it('binds the full input, exact selected/excluded IDs, source strings and locale presence', () => {
    const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8')) as {
      types: Array<{ typeId: number; inputKind: string; names: HostNames; namePresence: Record<string, boolean> }>
    }
    const rows = snapshot.types.filter(row => row.inputKind === 'equipment')
    expect(rows).toHaveLength(5085)
    expect(companion.excludedTypeIds).toEqual(excluded)
    expect(Object.keys(companion)).toEqual(['sourceContentSha256','equipmentIdSetSha256','projectedIdSetSha256','excludedTypeIds','namesByTypeId'])
    expect(digest(canonical.map(row => row.typeId))).toBe(companion.equipmentIdSetSha256)
    expect(digest(excluded)).toBe('1b64a18958126445c87e8ae7bdb5bf184dabecb74f36a088639e5f2cf8f81d85')
    const ids = Object.keys(namesById).map(Number)
    expect(ids).toHaveLength(5076)
    expect(digest(ids)).toBe('bc98f4aae15f4e20fcb81c7724645bc7481214647099f072729f7370a8fde41c')
    expect(digest(ids)).toBe(companion.projectedIdSetSha256)
    expect(ids).toEqual(rows.filter(row => !excluded.includes(row.typeId)).map(row => row.typeId))
    for (const row of rows) {
      if (excluded.includes(row.typeId)) { expect(Object.hasOwn(namesById, row.typeId)).toBe(false); continue }
      expect(namesById[row.typeId]).toEqual(row.names)
      expect(Object.keys(namesById[row.typeId]!)).toEqual(locales)
      for (const locale of locales) {
        expect(row.namePresence[locale]).toBe(true)
        expect(Object.hasOwn(namesById[row.typeId]!, locale)).toBe(true)
        expect(row.names[locale]).not.toBe('')
      }
    }
  })

  it('validates the deterministic equipment projection through the generator CLI', () => {
    expect(JSON.parse(run('--check'))).toMatchObject({ checked: true, rows: 5076, excluded: 9 })
  })

  it('preserves every canonical record/order/tree and exact search/type identity; exclusions have NO names key', async () => {
    const result = await client.search({ query: '' })
    expect(result.source).toBe('display-fixture')
    expect(Object.keys(result)).toEqual(['items','source'])
    expect(result.items.map(withoutNames)).toEqual(canonical)
    expect(digest(result.items.map(row => row.typeId), false)).toBe('0a2488b9a49fec16bc5ed1390faba4f17c2d46ebca6ad16065298047d5f796e9')
    expect(buildCatalogTree(result.items.map(withoutNames))).toEqual(buildCatalogTree(canonical))
    for (const item of result.items) {
      expect(await client.type(item.typeId)).toEqual({ status: 'available', value: item })
      expect(Object.keys(item)).toEqual(['typeId','name','englishName','groupId','path', ...(excluded.includes(item.typeId) ? [] : ['names'])])
      if (excluded.includes(item.typeId)) expect(Object.hasOwn(item, 'names')).toBe(false)
      else expect(item.names).toEqual(namesById[item.typeId])
      expect(Object.hasOwn(item, 'pathNames')).toBe(false)
    }
    const collision = result.items.filter(row => [15054,15070].includes(row.typeId))
    expect(collision[0]!.name).toBe(collision[1]!.name)
    expect(collision.find(row => row.typeId === 15054)).not.toHaveProperty('names')
    expect(collision.find(row => row.typeId === 15070)?.names).toEqual(namesById[15070])
    const hull = await client.type(587)
    expect(hull.status).toBe('available')
    if (hull.status === 'available') {
      expect(Object.keys(hull.value)).toEqual(['typeId','name','englishName','groupId','path','description'])
      expect(hull.value).toMatchObject({ typeId: 587, name: '裂谷级', englishName: 'Rifter', groupId: 25,
        path: ['舰船','护卫舰','标准护卫舰','米玛塔尔'] })
    }
    expect((await client.type(91174)).status).toBe('unavailable')
  })

  it('is exhaustively equivalent in seven displayed locales and individual contains-alias sets', () => {
    const legacyTerms: Readonly<Record<string, Partial<Record<string,string>>>> = terms
    for (const item of canonical.filter(row => !excluded.includes(row.typeId))) {
      const names = namesById[item.typeId]!
      expect(names.zh).toBe(item.name)
      expect(names.en).toBe(item.englishName)
      for (const locale of Object.keys(languages) as Language[]) {
        expect(officialName(names, locale, item.englishName)).toBe(gameName(item.name, item.englishName, locale))
      }
      const aliases = [item.name,item.englishName,toTraditional(item.name), ...Object.values(legacyTerms[item.name] ?? {})]
      const officialAliases = [item.englishName,...Object.values(names),toTraditional(names.zh!)]
      expect([...new Set(officialAliases)].sort()).toEqual([...new Set(aliases)].sort())
      for (const alias of officialAliases) {
        expect(matchesOfficialName(names, item.englishName, alias)).toBe(true)
        expect(matchesName(item.name, item.englishName, alias)).toBe(true)
      }
    }
  })

  it('keeps excluded legacy matching, raw ID/path checks, prefix boundaries and full-array paging behavior', async () => {
    const legacy = (query: string, prefix = false) => {
      const q = query.trim().toLocaleLowerCase()
      return canonical.filter(item => excluded.includes(item.typeId) && (!q ||
        [item.name,item.englishName,String(item.typeId),...item.path].some(value => prefix
          ? value.toLocaleLowerCase().startsWith(q) : value.toLocaleLowerCase().includes(q)) ||
        !prefix && matchesName(item.name,item.englishName,q))).map(row => row.typeId)
    }
    for (const query of ['','Reactive Armor Hardeners','Reaktive','Raysere', '爆炸','恐惧古斯塔斯钼质轨道弹 M', '84992','Ryhad', 'Nano','官员']) {
      for (const mode of ['contains','prefix'] as const) {
        const actual = await client.search({ query, mode })
        expect(actual.items.filter(row => excluded.includes(row.typeId)).map(row => row.typeId)).toEqual(legacy(query, mode === 'prefix'))
      }
    }
    for (const mode of ['contains','prefix'] as const) {
      for (const query of [' 178 ', '碳铅弹 S', 'CARBONIZED LEAD S', '射弹弹药', '炭化鉛', '碳鉛', 'Plomb']) {
        expect((await client.search({ query, mode })).items.some(row => row.typeId === 178)).toBe(true)
      }
      for (const query of ['SCarbonized', 'S Carbonized', 'Lead S炭化', 'Lead S 炭化', '军火和弹药射弹弹药']) {
        expect((await client.search({ query, mode })).items.some(row => row.typeId === 178)).toBe(false)
      }
    }
    expect((await client.search({ query: '化鉛' })).items.some(row => row.typeId === 178)).toBe(true)
    expect((await client.search({ query: '化鉛', mode: 'prefix' })).items.some(row => row.typeId === 178)).toBe(false)
    expect((await client.search({ query: '炭化鉛', filter: { path: ['无人机'] } })).items).toEqual([])
    expect((await client.search({ query: '炭化鉛', filter: { path: ['军火和弹药','射弹弹药'] } })).items.some(row => row.typeId === 178)).toBe(true)
    expect((await client.search({ query: '', filter: { path: ['军火和弹药','弹药'] } })).items).toEqual([])
    const controller = new AbortController(); controller.abort()
    expect(await client.search({ query: '', offset: 500, signal: controller.signal })).toEqual(await client.search({ query: '' }))
  })

  it('preserves missing/empty/English-only/OpenCC semantics without alternate Chinese aliases', () => {
    expect(officialName({ en:'English',ja:'' }, 'ja', 'Declared')).toBe('')
    expect(officialName({ en:'English' }, 'fr', 'Declared')).toBe('English')
    expect(officialName({ zh:'裂谷级' }, 'fr', 'Declared')).toBe('Declared')
    expect(officialName({ zh:'裂谷级' }, 'fr')).toBeUndefined()
    expect(officialName({ zh:'裂谷级' }, 'zh-TW')).toBe('裂谷級')
    expect(matchesOfficialName({ zh:'裂谷级' }, 'Rifter', '裂谷級', true)).toBe(true)
    expect(matchesOfficialName({ en:'English 级',ja:'裂谷级' }, 'English 级', 'English 級')).toBe(false)
    expect(matchesOfficialName({ ja:'裂谷级' }, 'English', '裂谷級')).toBe(false)
    expect(matchesOfficialName({ en:'English' }, 'Declared', 'EnglishDeclared')).toBe(false)
  })

  it.each([{ name:'LF',newline:'\n' }, { name:'CRLF',newline:'\r\n' }])('regenerates byte-identically from $name canonical/snapshot inputs', ({ newline }) => {
    const directory = mkdtempSync(join(tmpdir(), 'newfitlabgui-equipment-names-'))
    try {
      const input = join(directory,'equipment.json'), snapshot = join(directory,'snapshot.json'), output = join(directory,'names.json')
      writeFileSync(input,lf(readFileSync(canonicalPath,'utf8')).replace(/\n/g,newline))
      writeFileSync(snapshot,lf(readFileSync(snapshotPath,'utf8')).replace(/\n/g,newline))
      run('--equipment',input,'--snapshot',snapshot,'--output',output)
      expect(readFileSync(output,'utf8')).toBe(lf(readFileSync(companionPath,'utf8')))
    } finally { rmSync(directory,{ recursive:true,force:true }) }
  })

  it.each(['English name','Chinese locale presence','duplicate type ID','generator binding'] as const)('rejects source %s tampering', change => {
    const directory = mkdtempSync(join(tmpdir(), 'newfitlabgui-equipment-integrity-'))
    try {
      const input = join(directory,'input.json'), snapshot = JSON.parse(readFileSync(snapshotPath,'utf8'))
      const altered = structuredClone(snapshot)
      if (change === 'English name') altered.types[0].names.en += ' changed'
      if (change === 'Chinese locale presence') { delete altered.types[0].names.zh; altered.types[0].namePresence.zh = false }
      if (change === 'duplicate type ID') altered.types[1].typeId = altered.types[0].typeId
      if (change === 'generator binding') altered.provenance.generator.sha256 = '0'.repeat(64)
      writeFileSync(input,JSON.stringify(altered))
      expect(() => run('--snapshot',input,'--check')).toThrow(/snapshot integrity mismatch/)
    } finally { rmSync(directory,{ recursive:true,force:true }) }
  })

  it.each(['missing ID','extra ID','duplicate ID','order','name','path and group'] as const)('rejects canonical %s tampering', change => {
    const directory = mkdtempSync(join(tmpdir(), 'newfitlabgui-equipment-canonical-'))
    try {
      const input = join(directory,'input.json')
      const original = structuredClone(canonical)
      const altered = change === 'missing ID' ? original.slice(1) : change === 'extra ID' ? [...original,original[0]]
        : change === 'duplicate ID' ? [...original.slice(1),original[1]] : change === 'order' ? [...original].reverse()
        : original.map((row,index) => index ? row : change === 'name' ? { ...row,name:row.name+' changed' }
          : { ...row,path:['changed'],groupId:-1 })
      writeFileSync(input,JSON.stringify(altered))
      expect(() => run('--equipment',input,'--check')).toThrow(/canonical equipment input integrity mismatch/)
    } finally { rmSync(directory,{ recursive:true,force:true }) }
  })

  it.each(['source','missing','extra','exclusion'] as const)('rejects companion %s tampering', change => {
    const directory = mkdtempSync(join(tmpdir(), 'newfitlabgui-equipment-companion-'))
    try {
      const input = join(directory,'input.json')
      const altered: { excludedTypeIds:number[]; namesByTypeId:Record<string,HostNames> } = structuredClone(companion)
      if (change === 'source') altered.namesByTypeId['178'] = { ...altered.namesByTypeId['178'],fr:'changed' }
      if (change === 'missing') delete altered.namesByTypeId['178']
      if (change === 'extra') altered.namesByTypeId['20925'] = { en:'Alternate',zh:'invented' }
      if (change === 'exclusion') altered.excludedTypeIds.pop()
      writeFileSync(input,JSON.stringify(altered))
      expect(() => run('--output',input,'--check')).toThrow(/differs from deterministic projection/)
    } finally { rmSync(directory,{ recursive:true,force:true }) }
  })
})
