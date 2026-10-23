import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'

const root = new URL('../../', import.meta.url)
const contentSha256 = 'bd3b1556b08ff2db67d9ec1b16870a2b8e902e4263a5724738a355f05d87525e'
const generatorSha256 = 'd722846e1f4c0dc962c0c338302e9623eefe540044d0f948694c8943bf5148e8'
// Bind LF-normalized canonical bytes, including record order, across Git checkouts.
const canonicalSha256 = '7ff2708987e45d67c74c5c7a254e7d360661b68c37fd37deaf5cd7045cd324bf'
const equipmentIdSha256 = '55820bfec1b6e951a12f1a8708f990dd5d487f3d66969b93fde351703f374ff2'
const projectedIdSha256 = 'bc98f4aae15f4e20fcb81c7724645bc7481214647099f072729f7370a8fde41c'
// Deliberately unmigrated: legacy locale differences, Chinese conflicts, sparse locales.
const excludedTypeIds = [4403, 15054, 19660, 20925, 21410, 28668, 37479, 84992, 84993]
const locales = ['en', 'zh', 'ja', 'de', 'ru', 'fr']
const hash = value => createHash('sha256').update(value).digest('hex')
const lf = value => value.replace(/\r\n/g, '\n')
const sortedIds = rows => rows.map(row => row.typeId).sort((a, b) => a - b)
const idHash = ids => hash(`${JSON.stringify(ids)}\n`)
const { values } = parseArgs({ options: {
  snapshot: { type: 'string' }, equipment: { type: 'string' }, output: { type: 'string' }, check: { type: 'boolean' },
} })
const snapshot = JSON.parse(readFileSync(values.snapshot ?? new URL('tools/catalog/metadata-snapshot.json', root), 'utf8'))
const canonicalBytes = lf(readFileSync(values.equipment ?? new URL('src/lib/catalog/display-fixture.json', root), 'utf8'))
const canonical = JSON.parse(canonicalBytes)
const normalized = structuredClone(snapshot)
normalized.provenance.generator.sha256 = ''
if (hash(JSON.stringify(normalized)) !== contentSha256 || snapshot.provenance.generator.sha256 !== generatorSha256 ||
    hash(lf(readFileSync(new URL('tools/catalog/generate-metadata-snapshot.mjs', root), 'utf8'))) !== generatorSha256) {
  throw new Error('equipment names snapshot integrity mismatch')
}
if (hash(canonicalBytes) !== canonicalSha256) throw new Error('canonical equipment input integrity mismatch')
const rows = snapshot.types.filter(row => row.inputKind === 'equipment')
const ids = sortedIds(rows)
if (ids.length !== 5085 || new Set(ids).size !== 5085 || idHash(ids) !== equipmentIdSha256 ||
    JSON.stringify(sortedIds(canonical)) !== JSON.stringify(ids)) throw new Error('equipment names exact ID coverage mismatch')
const selected = ids.filter(id => !excludedTypeIds.includes(id))
if (selected.length !== 5076 || idHash(selected) !== projectedIdSha256) throw new Error('equipment names subset mismatch')
const byId = new Map(rows.map(row => [row.typeId, row]))
const canonicalById = new Map(canonical.map(row => [row.typeId, row]))
const namesByTypeId = {}
for (const typeId of ids) {
  const row = byId.get(typeId), original = canonicalById.get(typeId)
  if (row.disposition !== 'found' || row.names.en !== original.englishName || row.groupId.value !== original.groupId) {
    throw new Error(`canonical equipment discrepancy: ${typeId}`)
  }
  const names = {}
  for (const locale of locales) {
    if (typeof row.namePresence[locale] !== 'boolean' || row.namePresence[locale] !== Object.hasOwn(row.names, locale) ||
        row.namePresence[locale] && typeof row.names[locale] !== 'string') throw new Error(`invalid source locale: ${typeId}/${locale}`)
    // Missing stays omitted; explicit empty stays empty. No conversion or fallback in data.
    if (row.namePresence[locale]) names[locale] = row.names[locale]
  }
  if (excludedTypeIds.includes(typeId)) continue
  if (names.zh !== original.name || locales.some(locale => !row.namePresence[locale] || names[locale] === '')) {
    throw new Error(`non-equivalent equipment name: ${typeId}`)
  }
  namesByTypeId[typeId] = names
}
const companion = { sourceContentSha256: contentSha256, equipmentIdSetSha256: equipmentIdSha256,
  projectedIdSetSha256: projectedIdSha256, excludedTypeIds, namesByTypeId }
const encoded = `${JSON.stringify(companion, null, 2)}\n`
const output = values.output ?? new URL('src/lib/catalog/equipment-names.dev.json', root)
if (values.check) {
  if (lf(readFileSync(output, 'utf8')) !== encoded) throw new Error('equipment names companion differs from deterministic projection')
} else writeFileSync(output, encoded, 'utf8')
console.log(JSON.stringify({ checked: !!values.check, rows: selected.length, excluded: excludedTypeIds.length,
  bytes: Buffer.byteLength(encoded), sha256: hash(encoded) }))
