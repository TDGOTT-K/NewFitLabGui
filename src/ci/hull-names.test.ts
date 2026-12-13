import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import companion from '../lib/library/hull-names.dev.json'
import canonical from '../lib/library/catalog.json'
import { buildTree, exampleCatalog, exampleFits, filterFits, hullIndex, libraryTree, matchesScope, UNTAGGED,
  type LibraryFilter, type LibraryFit } from '../lib/library/model'
import * as hullNames from '../lib/library/names'
import * as localization from '../lib/catalog/localization'
import * as translator from '../lib/i18n/translator'
import terms from '../lib/i18n/locales/game-terms.json'
import { languages, type Language } from '../lib/i18n/languages'
import { toTraditional } from '../lib/i18n/vendor/opencc.js'
import type { HostNames } from '../lib/catalog/metadata'
import type { CatalogItem } from '../lib/catalog/types'

const path = (value: string) => fileURLToPath(new URL(value, import.meta.url))
const generator = path('../../tools/catalog/generate-hull-names.mjs')
const snapshotPath = path('../../tools/catalog/metadata-snapshot.json')
const canonicalPath = path('../lib/library/catalog.json')
const companionPath = path('../lib/library/hull-names.dev.json')
const run = (...args: string[]) => execFileSync(process.execPath, [generator, ...args], { encoding: 'utf8', stdio: 'pipe' })
const lf = (value: string) => value.replace(/\r\n/g, '\n')
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const digest = (ids: number[]) => hash(`${JSON.stringify([...ids].sort((a,b) => a-b))}\n`)
const excluded = [670,22448,91174]
const namesById: Readonly<Record<string, HostNames>> = companion.namesByTypeId
const locales = ['en','zh','ja','de','ru','fr'] as const
const fit = (shipId: number): LibraryFit => ({ ...exampleFits[0]!, id: `public-${shipId}`, shipId,
  name: 'Opaque title {name} <b>$&', notes: 'Opaque notes {notes}', tags: ['tag-one','tag-two'] })
const legacyFilter = (fits: readonly LibraryFit[], filter: LibraryFilter, tags: readonly string[], query: string) => {
  const q = query.trim().toLocaleLowerCase()
  return fits.filter(fit => {
    if (!matchesScope(fit,filter) || !tags.every(tag => tag === UNTAGGED ? !fit.tags.length : fit.tags.includes(tag))) return false
    const hull = hullIndex.get(fit.shipId)
    const text = fit.name + ' ' + (hull?.name ?? '') + ' ' + fit.tags.join(' ') + ' ' + fit.notes
    return text.toLocaleLowerCase().includes(q) ||
      !!hull && (String(hull.id).includes(q) || translator.matchesName(hull.name,hull.en,q))
  })
}
const unique = (values: string[]) => [...new Set(values)].sort()

afterEach(() => vi.restoreAllMocks())

it('uses exact-ID official aliases, not the legacy lookup, for equivalent DEV Library hulls', () => {
  const official = vi.spyOn(localization, 'matchesOfficialName')
  const legacy = vi.spyOn(translator, 'matchesName')
  const fits = [{ ...exampleFits[0]!, shipId: 582 }]
  expect(filterFits(fits, null, [], 'バンタム')).toEqual(fits)
  expect(official).toHaveBeenCalledWith(expect.objectContaining({ ja: 'バンタム' }), 'Bantam', 'バンタム')
  expect(legacy).not.toHaveBeenCalled()
})

describe('exact bounded DEV Library hull projection', () => {
  it('binds full412, selected409 and exact exclusions with source presence and no sparse records', () => {
    const snapshot = JSON.parse(readFileSync(snapshotPath,'utf8')) as {
      types: Array<{ typeId:number; inputKind:string; disposition:string; names:HostNames; namePresence:Record<string,boolean> }>
    }
    const rows = snapshot.types.filter(row => row.inputKind === 'hulls')
    expect(rows).toHaveLength(412)
    expect(new Set(rows.map(row => row.typeId)).size).toBe(412)
    expect(digest(rows.map(row => row.typeId))).toBe(companion.hullIdSetSha256)
    expect(digest(canonical.map(row => row.id))).toBe('d112bd0c0e5704707c001777028bcd489ce369443f1561f9fc06a321505cd8c0')
    expect(companion.excludedTypeIds).toEqual(excluded)
    expect(digest(excluded)).toBe('bfc235a24adaa78e795d6f5409e0acb44668ae400b514138fab480bf0e587f97')
    expect(Object.keys(companion)).toEqual(['sourceContentSha256','hullIdSetSha256','projectedIdSetSha256','excludedTypeIds','namesByTypeId'])
    const selected = Object.keys(namesById).map(Number)
    expect(selected).toHaveLength(409)
    expect(digest(selected)).toBe('f42b3fb599aa51cf19cfbbcc9767e52ee8d057f27ee0b6ce86da8344d9ee2246')
    expect(digest(selected)).toBe(companion.projectedIdSetSha256)
    expect(selected).toEqual(rows.filter(row => !excluded.includes(row.typeId)).map(row => row.typeId))
    for (const row of rows) {
      expect(row.disposition).toBe('found')
      for (const locale of locales) {
        expect(row.namePresence[locale]).toBe(true)
        expect(Object.hasOwn(row.names,locale)).toBe(true)
        expect(typeof row.names[locale]).toBe('string')
        expect(row.names[locale]).not.toBe('')
      }
      if (excluded.includes(row.typeId)) {
        expect(Object.hasOwn(namesById,row.typeId)).toBe(false)
        expect(hullNames.libraryHullNames(row.typeId)).toBeUndefined()
      } else {
        expect(Object.keys(namesById[row.typeId]!)).toEqual(locales)
        expect(hullNames.libraryHullNames(row.typeId)).toEqual(row.names)
      }
    }
    expect(hullNames.libraryHullNames(999999)).toBeUndefined()
    expect(JSON.parse(run('--check'))).toMatchObject({ checked:true,rows:409,excluded:3,bytes:74940 })
  })

  it('leaves canonical rows/hullIndex mapless and the tree unchanged; isolates the ancillary Inspector DEV consumer', () => {
    expect(hash(lf(readFileSync(canonicalPath,'utf8')))).toBe('71d242097a93ce6e1a02ea2e24f68c55eb78b984bddd8946f9de93160e8be031')
    expect(exampleCatalog).toEqual(canonical)
    expect([...hullIndex.values()]).toEqual(canonical)
    expect(libraryTree).toEqual(buildTree(canonical))
    for (const hull of exampleCatalog) expect(Object.keys(hull)).toEqual(['id','name','en','path'])
    const inspector = readFileSync(path('../lib/ui/workbench/FittingInspector.svelte'),'utf8')
    expect(inspector).toContain("import companion from '../../library/hull-names.dev.json'")
    expect(inspector).toContain('import.meta.env.DEV ? companion.namesByTypeId : {}')
    expect(inspector).toContain('language.item({ name: hull.name, englishName: hull.en, ...(names ? { names } : {}) })')
    expect(inspector).toContain("officialHull ? language.item(officialHull) : workbench.catalogClient.source === 'engine'")
    expect(inspector).toContain("{officialHull?.englishName ?? (workbench.catalogClient.source === 'engine' ? '' : hull?.en ?? t('inspector.shipLabel'))}")
    expect(inspector).not.toMatch(/libraryHullNames|library\/names|hull\.(?:name|en|names)\s*=/)
  })

  it('exhaustively preserves all seven displays and exact contains-alias sets for the409 subset', () => {
    const legacyTerms: Readonly<Record<string, Record<string,string>>> = terms
    const changedDisplays: number[] = [], changedAliases: number[] = []
    const snapshot = JSON.parse(readFileSync(snapshotPath,'utf8')) as {
      types: Array<{ typeId:number; inputKind:string; names:HostNames }>
    }
    const source = new Map(snapshot.types.filter(row => row.inputKind === 'hulls').map(row => [row.typeId,row.names]))
    for (const hull of canonical) {
      const names = source.get(hull.id)!
      const oldAliases = unique([hull.name,hull.en,toTraditional(hull.name),...Object.values(legacyTerms[hull.name] ?? {})])
      const nextAliases = unique([hull.en,...Object.values(names),toTraditional(names.zh!)])
      if (JSON.stringify(oldAliases) !== JSON.stringify(nextAliases)) changedAliases.push(hull.id)
      if ((Object.keys(languages) as Language[]).some(locale =>
        localization.officialName(names,locale,hull.en) !== translator.gameName(hull.name,hull.en,locale))) changedDisplays.push(hull.id)
      if (excluded.includes(hull.id)) continue
      expect(names.zh).toBe(hull.name); expect(names.en).toBe(hull.en)
      expect(nextAliases).toEqual(oldAliases)
      for (const locale of Object.keys(languages) as Language[]) {
        expect(localization.officialName(hullNames.libraryHullNames(hull.id),locale,hull.en)).toBe(translator.gameName(hull.name,hull.en,locale))
      }
      const fits = [fit(hull.id)]
      for (const alias of nextAliases) {
        expect(filterFits(fits,null,[],alias)).toEqual(fits)
        expect(filterFits(fits,null,[],` ${alias.toUpperCase()} `)).toEqual(legacyFilter(fits,null,[],` ${alias.toUpperCase()} `))
      }
    }
    expect(changedDisplays).toEqual(excluded)
    expect(changedAliases).toEqual(excluded)
  })

  it('keeps the three unresolved rows on their exact legacy display/search path', () => {
    for (const [id,query] of [[670,'Kapseln'],[22448,'サルベーション'],[91174,'堅韌']] as const) {
      const legacy = vi.spyOn(translator,'matchesName'), official = vi.spyOn(localization,'matchesOfficialName')
      const fits = [fit(id)]
      expect(filterFits(fits,null,[],query)).toEqual(fits)
      expect(legacy).toHaveBeenCalled()
      expect(official).not.toHaveBeenCalled()
      vi.restoreAllMocks()
    }
    const fits = excluded.map(fit)
    for (const query of ['', 'Capsules','Капсулы','Salvation','Absolution','サルベーション','アブソリューション',
      '坚韧','堅韌','坚毅者','堅毅者','パーサヴィアランス','Perseverance']) {
      expect(filterFits(fits,null,[],query)).toEqual(legacyFilter(fits,null,[],query))
    }
  })

  it('preserves literal phrases, hull ID substrings, scope/all-tags, query normalization and order without path aliases', () => {
    const fits = [fit(582),fit(670),fit(22448),fit(91174),{ ...fit(587),tags:[] },fit(999999)]
    for (const query of ['', '   ','OPAQUE','{name} <b>$& 矮脚鸡级','级 Bantam','Bantam Opaque notes',
      '{notes} tag-one','tag-one tag-two','<b>$&  Opaque',' バンタム ','裂谷級','582','护卫舰','Standard Frigate',
      '矮脚鸡级 tag-one','tag-two Opaque notes','裂谷级  Opaque','58','448','999999','public-582']) {
      for (const scope of [null,{ hullId:582 },{ path:['舰船','护卫舰'] },{ path:['unmatched'] }]) {
        for (const tags of [[],['tag-one'],['tag-one','missing'],[UNTAGGED]]) {
          expect(filterFits(fits,scope,tags,query)).toEqual(legacyFilter(fits,scope,tags,query))
        }
      }
    }
    expect(filterFits([fit(582)],null,[],'ンタム')).toEqual([fit(582)])
    expect(filterFits([fit(582)],null,[],'582')).toEqual([fit(582)])
    expect(filterFits([fit(582)],null,[],'护卫舰')).toEqual([])
  })

  it('keeps Host maps authoritative, including a truthy empty map and missing Host metadata', () => {
    const lookup = vi.spyOn(hullNames,'libraryHullNames'), legacy = vi.spyOn(translator,'matchesName')
    const fits = [fit(582)]
    const host: CatalogItem = { typeId:582,name:'Host identity',englishName:'Host identity',names:{ en:'Host only',ja:'Host ja' },groupId:25,path:[] }
    expect(filterFits(fits,null,[],'バンタム',{})).toEqual([])
    expect(filterFits(fits,null,[],'Bantam',{ 582:host })).toEqual([])
    expect(filterFits(fits,null,[],'Host ja',{ 582:host })).toEqual(fits)
    expect(filterFits(fits,null,[],'Opaque',{})).toEqual(fits)
    expect(filterFits(fits,null,[],'バンタム',{ 582:{ ...host,names:{} } })).toEqual([])
    expect(lookup).not.toHaveBeenCalled(); expect(legacy).not.toHaveBeenCalled()
  })

  it('retains missing/empty/English/OpenCC semantics at the unchanged helper boundary', () => {
    expect(localization.officialName({ en:'English',ja:'' },'ja','Declared')).toBe('')
    expect(localization.officialName({ en:'English' },'fr','Declared')).toBe('English')
    expect(localization.officialName({ zh:'裂谷级' },'fr','Declared')).toBe('Declared')
    expect(localization.officialName({ zh:'裂谷级' },'fr')).toBeUndefined()
    expect(localization.officialName({ zh:'裂谷级' },'zh-TW')).toBe('裂谷級')
    expect(localization.matchesOfficialName({ zh:'裂谷级' },'Rifter','裂谷級')).toBe(true)
    expect(localization.matchesOfficialName({ en:'English 级' },'Declared','English 級')).toBe(false)
    expect(localization.matchesOfficialName({ ja:'裂谷级' },'Declared','裂谷級')).toBe(false)
  })

  it.each([{ name:'LF',newline:'\n' }, { name:'CRLF',newline:'\r\n' }])('generates byte-identically from $name canonical/snapshot inputs', ({ newline }) => {
    const directory = mkdtempSync(join(tmpdir(),'newfitlabgui-hull-names-'))
    try {
      const hulls = join(directory,'hulls.json'), snapshot = join(directory,'snapshot.json'), output = join(directory,'names.json')
      writeFileSync(hulls,lf(readFileSync(canonicalPath,'utf8')).replace(/\n/g,newline))
      writeFileSync(snapshot,lf(readFileSync(snapshotPath,'utf8')).replace(/\n/g,newline))
      run('--hulls',hulls,'--snapshot',snapshot,'--output',output)
      expect(readFileSync(output,'utf8')).toBe(lf(readFileSync(companionPath,'utf8')))
    } finally { rmSync(directory,{ recursive:true,force:true }) }
  })

  it.each(['name','presence','missing','extra','duplicate','reassigned','generator'] as const)('rejects snapshot %s tampering', change => {
    const directory = mkdtempSync(join(tmpdir(),'newfitlabgui-hull-source-'))
    try {
      const input = join(directory,'snapshot.json'), snapshot = JSON.parse(readFileSync(snapshotPath,'utf8'))
      const index = snapshot.types.findIndex((row: { inputKind:string }) => row.inputKind === 'hulls')
      const altered = snapshot, row = altered.types[index]
      if (change === 'name') row.names.ja += ' changed'
      if (change === 'presence') { delete row.names.zh; row.namePresence.zh = false }
      if (change === 'missing') altered.types.splice(index,1)
      if (change === 'extra') altered.types.push({ ...row,typeId:999999 })
      if (change === 'duplicate') altered.types[index+1].typeId = row.typeId
      if (change === 'reassigned') row.inputKind = 'equipment'
      if (change === 'generator') altered.provenance.generator.sha256 = '0'.repeat(64)
      writeFileSync(input,JSON.stringify(altered))
      expect(() => run('--snapshot',input,'--check')).toThrow(/snapshot integrity mismatch/)
    } finally { rmSync(directory,{ recursive:true,force:true }) }
  })

  it.each(['missing','extra','duplicate','order','id','name','en','path'] as const)('rejects canonical %s tampering', change => {
    const directory = mkdtempSync(join(tmpdir(),'newfitlabgui-hull-canonical-'))
    try {
      const input = join(directory,'hulls.json')
      const fields = { id:999999,name:'changed',en:'changed',path:['changed'] }
      const altered = change === 'missing' ? canonical.slice(1) : change === 'extra' ? [...canonical,canonical[0]]
        : change === 'duplicate' ? [...canonical.slice(1),canonical[1]] : change === 'order' ? [...canonical].reverse()
        : canonical.map((row,i) => i ? row : { ...row,[change]:fields[change] })
      writeFileSync(input,JSON.stringify(altered))
      expect(() => run('--hulls',input,'--check')).toThrow(/canonical hull input integrity mismatch/)
    } finally { rmSync(directory,{ recursive:true,force:true }) }
  })

  it.each(['name','binding','missing','extra','exclusion'] as const)('rejects companion %s tampering', change => {
    const directory = mkdtempSync(join(tmpdir(),'newfitlabgui-hull-companion-'))
    try {
      const input = join(directory,'names.json')
      const altered: { sourceContentSha256:string; excludedTypeIds:number[]; namesByTypeId:Record<string,HostNames> } = structuredClone(companion)
      if (change === 'name') altered.namesByTypeId['582'] = { ...altered.namesByTypeId['582'],ja:'changed' }
      if (change === 'binding') altered.sourceContentSha256 = '0'.repeat(64)
      if (change === 'missing') delete altered.namesByTypeId['582']
      if (change === 'extra') altered.namesByTypeId['670'] = { en:'Capsule',zh:'alternate' }
      if (change === 'exclusion') altered.excludedTypeIds.pop()
      writeFileSync(input,JSON.stringify(altered))
      expect(() => run('--output',input,'--check')).toThrow(/differs from deterministic projection/)
    } finally { rmSync(directory,{ recursive:true,force:true }) }
  })
})
