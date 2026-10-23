import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'

const root = new URL('../../', import.meta.url)
const contentSha256 = 'bd3b1556b08ff2db67d9ec1b16870a2b8e902e4263a5724738a355f05d87525e'
const generatorSha256 = 'd722846e1f4c0dc962c0c338302e9623eefe540044d0f948694c8943bf5148e8'
// Bind every canonical field and array position, independent of checkout newlines.
const canonicalSha256 = '71d242097a93ce6e1a02ea2e24f68c55eb78b984bddd8946f9de93160e8be031'
const hullIdSha256 = 'd112bd0c0e5704707c001777028bcd489ce369443f1561f9fc06a321505cd8c0'
const projectedIdSha256 = 'f42b3fb599aa51cf19cfbbcc9767e52ee8d057f27ee0b6ce86da8344d9ee2246'
// Deliberately unmigrated: legacy locale/search differences and the Chinese conflict.
const excludedTypeIds = [670, 22448, 91174]
const locales = ['en', 'zh', 'ja', 'de', 'ru', 'fr']
const hash = value => createHash('sha256').update(value).digest('hex')
const lf = value => value.replace(/\r\n/g, '\n')
const idHash = ids => hash(`${JSON.stringify(ids)}\n`)
const { values } = parseArgs({ options: {
  snapshot: { type: 'string' }, hulls: { type: 'string' }, output: { type: 'string' }, check: { type: 'boolean' },
} })
const snapshot = JSON.parse(readFileSync(values.snapshot ?? new URL('tools/catalog/metadata-snapshot.json', root), 'utf8'))
const canonicalBytes = lf(readFileSync(values.hulls ?? new URL('src/lib/library/catalog.json', root), 'utf8'))
const canonical = JSON.parse(canonicalBytes)
const normalized = structuredClone(snapshot)
normalized.provenance.generator.sha256 = ''
if (hash(JSON.stringify(normalized)) !== contentSha256 || snapshot.provenance.generator.sha256 !== generatorSha256 ||
    hash(lf(readFileSync(new URL('tools/catalog/generate-metadata-snapshot.mjs', root), 'utf8'))) !== generatorSha256) {
  throw new Error('hull names snapshot integrity mismatch')
}
if (hash(canonicalBytes) !== canonicalSha256) throw new Error('canonical hull input integrity mismatch')
const rows = snapshot.types.filter(row => row.inputKind === 'hulls')
const ids = rows.map(row => row.typeId).sort((a, b) => a - b)
if (ids.length !== 412 || new Set(ids).size !== 412 || idHash(ids) !== hullIdSha256 ||
    JSON.stringify(canonical.map(row => row.id).sort((a, b) => a - b)) !== JSON.stringify(ids)) {
  throw new Error('hull names exact ID coverage mismatch')
}
const selected = ids.filter(id => !excludedTypeIds.includes(id))
if (selected.length !== 409 || idHash(selected) !== projectedIdSha256) throw new Error('hull names subset mismatch')
const byId = new Map(rows.map(row => [row.typeId, row]))
const canonicalById = new Map(canonical.map(row => [row.id, row]))
const namesByTypeId = {}
for (const typeId of ids) {
  const row = byId.get(typeId), original = canonicalById.get(typeId)
  if (row.disposition !== 'found' || row.names.en !== original.en) throw new Error(`canonical hull discrepancy: ${typeId}`)
  const names = {}
  for (const locale of locales) {
    if (typeof row.namePresence[locale] !== 'boolean' || row.namePresence[locale] !== Object.hasOwn(row.names, locale) ||
        row.namePresence[locale] !== row.sourceNameLocales.includes(locale) ||
        row.namePresence[locale] !== row.provenance.fields[`names.${locale}`]?.present ||
        row.namePresence[locale] && typeof row.names[locale] !== 'string') throw new Error(`invalid source locale: ${typeId}/${locale}`)
    // Missing remains omitted; explicit empty remains empty. No conversion or fallback in data.
    if (row.namePresence[locale]) names[locale] = row.names[locale]
  }
  if (excludedTypeIds.includes(typeId)) continue
  if (names.zh !== original.name || locales.some(locale => !row.namePresence[locale] || names[locale] === '')) {
    throw new Error(`non-equivalent hull name: ${typeId}`)
  }
  namesByTypeId[typeId] = names
}
const companion = { sourceContentSha256: contentSha256, hullIdSetSha256: hullIdSha256,
  projectedIdSetSha256: projectedIdSha256, excludedTypeIds, namesByTypeId }
const encoded = `${JSON.stringify(companion, null, 2)}\n`
const output = values.output ?? new URL('src/lib/library/hull-names.dev.json', root)
if (values.check) {
  if (lf(readFileSync(output, 'utf8')) !== encoded) throw new Error('hull names companion differs from deterministic projection')
} else writeFileSync(output, encoded, 'utf8')
console.log(JSON.stringify({ checked: !!values.check, rows: selected.length, excluded: excludedTypeIds.length,
  bytes: Buffer.byteLength(encoded), sha256: hash(encoded) }))
