import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'

const root = new URL('../../', import.meta.url)
const contentSha256 = 'bd3b1556b08ff2db67d9ec1b16870a2b8e902e4263a5724738a355f05d87525e'
const generatorSha256 = 'd722846e1f4c0dc962c0c338302e9623eefe540044d0f948694c8943bf5148e8'
// Original fixture is CRLF; bind its LF-normalized bytes for portable Git checkouts.
const skillSha256 = '8290e0016507ea0ab434576795756491bfebf473d0dfe11028de5d0cc42bb7bf'
const skillIdSha256 = 'e05bd1e3b62124289488655eaa2f751e62ce10a9bd26cb39966e1f01615e1785'
const locales = ['en', 'zh', 'ja', 'de', 'ru', 'fr']
const hash = value => createHash('sha256').update(value).digest('hex')
const lf = value => value.replace(/\r\n/g, '\n')
const { values } = parseArgs({ options: {
  snapshot: { type: 'string' }, skills: { type: 'string' }, output: { type: 'string' }, check: { type: 'boolean' },
} })
const snapshot = JSON.parse(readFileSync(values.snapshot ?? new URL('tools/catalog/metadata-snapshot.json', root), 'utf8'))
const canonicalBytes = lf(readFileSync(values.skills ?? new URL('src/lib/characters/display-skills.json', root), 'utf8'))
const canonical = JSON.parse(canonicalBytes)
const normalized = structuredClone(snapshot)
normalized.provenance.generator.sha256 = ''
if (hash(JSON.stringify(normalized)) !== contentSha256 || snapshot.provenance.generator.sha256 !== generatorSha256) {
  throw new Error('skill names snapshot integrity mismatch')
}
if (hash(canonicalBytes) !== skillSha256) throw new Error('canonical skill input integrity mismatch')
const rows = snapshot.types.filter(row => row.inputKind === 'skills')
const ids = rows.map(row => row.typeId).sort((a, b) => a - b)
if (ids.length !== 505 || new Set(ids).size !== 505 || hash(`${JSON.stringify(ids)}\n`) !== skillIdSha256 ||
    JSON.stringify(canonical.map(row => row.typeId).sort((a, b) => a - b)) !== JSON.stringify(ids)) {
  throw new Error('skill names exact ID coverage mismatch')
}
const byId = new Map(rows.map(row => [row.typeId, row]))
const namesByTypeId = {}
for (const typeId of ids) {
  const row = byId.get(typeId)
  const original = canonical.find(skill => skill.typeId === typeId)
  if (row.disposition !== 'found' || row.names.zh !== original.name || row.names.en !== original.englishName) {
    throw new Error(`canonical skill name discrepancy: ${typeId}`)
  }
  const names = {}
  for (const locale of locales) {
    if (typeof row.namePresence[locale] !== 'boolean' || row.namePresence[locale] !== Object.hasOwn(row.names, locale) ||
        row.namePresence[locale] && typeof row.names[locale] !== 'string') throw new Error(`invalid source locale: ${typeId}/${locale}`)
    // Missing stays omitted; explicit empty stays empty. No fallback or OpenCC in source data.
    if (row.namePresence[locale]) names[locale] = row.names[locale]
  }
  namesByTypeId[typeId] = names
}
const companion = { sourceContentSha256: contentSha256, skillIdSetSha256: skillIdSha256, namesByTypeId }
const encoded = `${JSON.stringify(companion, null, 2)}\n`
const output = values.output ?? new URL('src/lib/characters/skill-names.dev.json', root)
if (values.check) {
  if (lf(readFileSync(output, 'utf8')) !== encoded) throw new Error('skill names companion differs from deterministic projection')
} else writeFileSync(output, encoded, 'utf8')
console.log(JSON.stringify({ checked: !!values.check, rows: ids.length, bytes: Buffer.byteLength(encoded), sha256: hash(encoded) }))
