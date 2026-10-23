import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

const LOCALES = ['en', 'zh', 'ja', 'de', 'ru', 'fr']
const EXPECTED_EXTRACT_SHA256 = '9770b929b1c14d370e146e35a030e09388807e3314683ab47d2d75346143678e'
const EXPECTED_SOURCE_SHA256 = 'ae0c9a8f2b695f3d425fa32db3f6087e6c8e7094e016d9c7f78b147a30a182d2'
const EXPECTED_UNION_SHA256 = '87404ce3e0310bab66a89918f994466dcbde2c286d578864eda2a64a745644d1'
const EXPECTED_CONTENT_SHA256 = 'bd3b1556b08ff2db67d9ec1b16870a2b8e902e4263a5724738a355f05d87525e'

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const sourceSha256 = bytes => sha256(Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n'), 'utf8'))
const readJson = path => JSON.parse(readFileSync(path, 'utf8'))
const stable = value => JSON.stringify(value)
const idDigest = ids => sha256(Buffer.from(`${stable([...ids].sort((a, b) => a - b))}\n`, 'utf8'))
const contentDigest = snapshot => {
  const normalized = structuredClone(snapshot)
  normalized.provenance.generator.sha256 = ''
  return sha256(Buffer.from(stable(normalized), 'utf8'))
}

function requireExtract(extract, extractSha256) {
  if (extractSha256 !== EXPECTED_EXTRACT_SHA256) throw new Error(`unexpected #110 extract hash: ${extractSha256}`)
  if (extract.schema !== 'newfitlabgui-110-metadata-extract/v1') throw new Error('unexpected #110 extract schema')
  if (extract.provenance?.sourceSha256 !== EXPECTED_SOURCE_SHA256) throw new Error('source lock mismatch')
  if (extract.scope?.unionRows !== 6002 || extract.scope?.unionIdSetSha256 !== EXPECTED_UNION_SHA256) throw new Error('scope union mismatch')
  if (extract.types?.length !== 6002 || extract.groups?.length !== 299 || extract.categories?.length !== 5 || extract.skillGroupJoins?.length !== 505) {
    throw new Error('incomplete #110 extract coverage')
  }
  if (extract.types.some(row => row.disposition !== 'found')) throw new Error('non-found type disposition in #110 extract')
}

function makeDiscrepancies(extract) {
  const discrepancies = [...extract.discrepancies]
  for (const row of extract.types) {
    for (const locale of LOCALES) {
      if (!row.namePresence[locale]) {
        discrepancies.push({
          kind: 'missing-locale',
          inputKind: row.inputKind,
          typeId: row.typeId,
          locale,
          sourcePresent: false,
          source: row.provenance.fields[`names.${locale}`],
        })
      } else if (row.names[locale] === '') {
        discrepancies.push({
          kind: 'empty-locale',
          inputKind: row.inputKind,
          typeId: row.typeId,
          locale,
          sourcePresent: true,
          sourceValue: '',
          source: row.provenance.fields[`names.${locale}`],
        })
      }
    }
  }
  return discrepancies
}

function buildSnapshot(extract, extractSha256, generatorSha256) {
  const typeById = new Map(extract.types.map(row => [row.typeId, row]))
  const discrepancies = makeDiscrepancies(extract)
  return {
    schema: 'newfitlabgui-110-localization-metadata/v1',
    packaging: {
      runtimeImported: false,
      devOnly: true,
      shipped: false,
      path: 'tools/catalog/metadata-snapshot.json',
      note: 'Passive preparation artifact. Consumer migration and packaging are separately scoped.'
    },
    provenance: {
      source: {
        url: extract.provenance.sourceUrl,
        bytes: extract.provenance.sourceBytes,
        sha256: extract.provenance.sourceSha256,
        dataBuild: extract.provenance.dataBuild,
        importerCommit: extract.provenance.hostImporterCommit
      },
      extract: {
        schema: extract.schema,
        sha256: extractSha256,
        scope: extract.scope,
        members: extract.members,
        script: extract.provenance.script
      },
      generator: {
        path: 'tools/catalog/generate-metadata-snapshot.mjs',
        sha256: generatorSha256,
        deterministic: true
      },
      license: {
        status: 'unchanged',
        note: 'Future packaging must retain the upstream SDE attribution and applicable license; this unshipped snapshot adds no dependency or license text.'
      }
    },
    coverage: {
      unionRows: 6002,
      unionIdSetSha256: extract.scope.unionIdSetSha256,
      partitions: extract.scope.partitions,
      groupRows: extract.groups.length,
      categoryRows: extract.categories.length,
      skillJoinRows: extract.skillGroupJoins.length
    },
    types: extract.types.map(row => ({
      typeId: row.typeId,
      inputKind: row.inputKind,
      disposition: row.disposition,
      groupId: { present: true, value: row.groupId, source: row.provenance.fields.groupId },
      categoryId: { present: true, value: row.categoryId, source: row.provenance.fields.categoryId },
      published: row.published,
      publishedPresent: row.publishedPresent,
      names: row.names,
      namePresence: row.namePresence,
      sourceNameLocales: row.sourceNameLocales,
      provenance: row.provenance
    })),
    groups: extract.groups,
    categories: extract.categories,
    skillGroupJoins: extract.skillGroupJoins.map(join => {
      const type = typeById.get(join.typeId)
      if (!type) throw new Error(`skill join references unknown type ${join.typeId}`)
      return {
        typeId: join.typeId,
        disposition: join.disposition,
        groupId: join.groupId,
        categoryId: join.categoryId,
        source: type.provenance
      }
    }),
    discrepancies,
    taxonomyBridge: {
      status: 'not-included',
      authorityAssignments: 0,
      note: 'Canonical path/group/faction/market lineage is not represented; no names, paths, icons, positions, or descendant sets are used as a bridge.'
    }
  }
}

function validateSnapshot(snapshot) {
  if (snapshot.schema !== 'newfitlabgui-110-localization-metadata/v1') throw new Error('snapshot schema mismatch')
  if (snapshot.packaging?.runtimeImported !== false || snapshot.packaging?.shipped !== false || snapshot.packaging?.devOnly !== true) {
    throw new Error('snapshot packaging is not passive/dev-only')
  }
  if (snapshot.provenance?.source?.sha256 !== EXPECTED_SOURCE_SHA256) throw new Error('snapshot source hash mismatch')
  if (contentDigest(snapshot) !== EXPECTED_CONTENT_SHA256) throw new Error('snapshot content integrity mismatch')
  const generatorPath = new URL('./generate-metadata-snapshot.mjs', import.meta.url)
  const currentGeneratorSha256 = sourceSha256(readFileSync(generatorPath))
  if (snapshot.provenance?.generator?.sha256 !== currentGeneratorSha256) throw new Error('snapshot generator binding mismatch')
  if (snapshot.coverage?.unionRows !== 6002 || snapshot.coverage?.unionIdSetSha256 !== EXPECTED_UNION_SHA256) throw new Error('snapshot scope mismatch')
  if (snapshot.types?.length !== 6002 || snapshot.groups?.length !== 299 || snapshot.categories?.length !== 5 || snapshot.skillGroupJoins?.length !== 505) {
    throw new Error('snapshot coverage mismatch')
  }
  const ids = snapshot.types.map(row => row.typeId)
  if (ids.some((id, index) => id !== [...ids].sort((a, b) => a - b)[index]) || new Set(ids).size !== 6002 || idDigest(ids) !== EXPECTED_UNION_SHA256) {
    throw new Error('snapshot type IDs are not the verified sorted union')
  }
  const groupIds = new Set(snapshot.groups.map(row => row.groupId))
  const categoryIds = new Set(snapshot.categories.map(row => row.categoryId))
  for (const row of snapshot.types) {
    if (row.disposition !== 'found') throw new Error(`non-found snapshot row ${row.typeId}`)
    if (!row.groupId?.present || !groupIds.has(row.groupId.value) || !row.categoryId?.present || !categoryIds.has(row.categoryId.value)) {
      throw new Error(`broken stable join for ${row.typeId}`)
    }
    for (const locale of LOCALES) if (typeof row.namePresence?.[locale] !== 'boolean') throw new Error(`missing locale presence for ${row.typeId}/${locale}`)
  }
  for (const join of snapshot.skillGroupJoins) {
    if (!snapshot.types.some(row => row.typeId === join.typeId && row.inputKind === 'skills')) throw new Error(`skill join outside skill partition: ${join.typeId}`)
  }
  if (snapshot.taxonomyBridge?.authorityAssignments !== 0 || snapshot.taxonomyBridge?.status !== 'not-included') throw new Error('taxonomy bridge was introduced')
  const missing = snapshot.discrepancies.filter(row => row.kind === 'missing-locale')
  if (missing.length !== 10 || !missing.every(row => row.sourcePresent === false)) throw new Error('missing locale discrepancies were not preserved')
  const immutable = snapshot.discrepancies.filter(row => row.kind === 'immutable-zh-reference')
  if (immutable.length !== 5) throw new Error('immutable Chinese discrepancies were not preserved')
  return { types: snapshot.types.length, groups: snapshot.groups.length, categories: snapshot.categories.length, skillJoins: snapshot.skillGroupJoins.length, discrepancies: snapshot.discrepancies.length }
}

function main() {
  const args = process.argv.slice(2)
  if (args[0] === '--check') {
    const snapshot = readJson(args[1])
    console.log(JSON.stringify({ checked: true, ...validateSnapshot(snapshot) }))
    return
  }
  if (args[0] !== '--input' || args[2] !== '--output') throw new Error('usage: --input metadata-extract.json --output metadata-snapshot.json')
  const inputPath = args[1]
  const outputPath = args[3]
  const inputBytes = readFileSync(inputPath)
  const extract = JSON.parse(inputBytes.toString('utf8'))
  requireExtract(extract, sha256(inputBytes))
  const generatorPath = new URL('./generate-metadata-snapshot.mjs', import.meta.url)
  const generatorBytes = readFileSync(generatorPath)
  const snapshot = buildSnapshot(extract, sha256(inputBytes), sourceSha256(generatorBytes))
  validateSnapshot(snapshot)
  const encoded = `${JSON.stringify(snapshot, null, 2)}\n`
  writeFileSync(outputPath, encoded, 'utf8')
  console.log(JSON.stringify({ generated: true, bytes: Buffer.byteLength(encoded), sha256: sha256(Buffer.from(encoded)) }))
}

main()
