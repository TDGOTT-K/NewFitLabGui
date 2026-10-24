import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'

const root = new URL('../../', import.meta.url)
// The existing passive snapshot/canonical bindings; no new source or taxonomy authority.
const contentSha256 = 'bd3b1556b08ff2db67d9ec1b16870a2b8e902e4263a5724738a355f05d87525e'
const generatorSha256 = 'd722846e1f4c0dc962c0c338302e9623eefe540044d0f948694c8943bf5148e8'
const skillSha256 = '8290e0016507ea0ab434576795756491bfebf473d0dfe11028de5d0cc42bb7bf'
const locales = ['en', 'zh', 'ja', 'de', 'ru', 'fr']
const hash = value => createHash('sha256').update(value).digest('hex')
const lf = value => value.replace(/\r\n/g, '\n')
// Exhaustive raw-bucket dispositions, in fixture encounter order. These are
// presentation checks against ALL members, not canonical native identities.
const dispositions = [
  ['行星管理', [[1241, 5]], 'eligible'],
  ['飞船操控学', [[257, 90]], 'eligible'],
  ['射击学', [[255, 65]], 'eligible'],
  ['工程学', [[1216, 15]], 'eligible'],
  ['导弹', [[256, 31]], 'eligible'],
  ['舰队支援理论', [[258, 19]], 'zh-conflict'],
  ['社会学', [[278, 10]], 'eligible'],
  ['军团管理', [[266, 5]], 'eligible'],
  ['建筑管理', [[1545, 7]], 'eligible'],
  ['生产', [[268, 13]], 'eligible'],
  ['资源处理', [[258, 1], [1218, 35]], 'mixed'],
  ['装甲', [[1210, 14]], 'eligible'],
  ['科学', [[270, 43]], 'eligible'],
  ['神经增强', [[1220, 9]], 'eligible'],
  ['扫描', [[1217, 7]], 'eligible'],
  ['护盾', [[1209, 13]], 'eligible'],
  ['电子系统', [[272, 15]], 'eligible'],
  ['锁定系统', [[1213, 8]], 'eligible'],
  ['无人机', [[273, 28]], 'eligible'],
  ['贸易学', [[274, 15]], 'eligible'],
  ['导航学', [[275, 15]], 'eligible'],
  ['改装件', [[269, 10]], 'eligible'],
  ['子系统', [[1240, 16]], 'eligible'],
  ['排序', [[4734, 16]], 'eligible'],
]
const { values } = parseArgs({ options: {
  snapshot: { type: 'string' }, skills: { type: 'string' }, output: { type: 'string' }, check: { type: 'boolean' },
} })
const snapshot = JSON.parse(readFileSync(values.snapshot ?? new URL('tools/catalog/metadata-snapshot.json', root), 'utf8'))
const canonicalBytes = lf(readFileSync(values.skills ?? new URL('src/lib/characters/display-skills.json', root), 'utf8'))
const skills = JSON.parse(canonicalBytes)
const normalized = structuredClone(snapshot)
normalized.provenance.generator.sha256 = ''
if (hash(JSON.stringify(normalized)) !== contentSha256 || snapshot.provenance.generator.sha256 !== generatorSha256) {
  throw new Error('skill group snapshot integrity mismatch')
}
if (hash(canonicalBytes) !== skillSha256) throw new Error('canonical skill input integrity mismatch')
if (snapshot.taxonomyBridge.status !== 'not-included' || snapshot.taxonomyBridge.authorityAssignments !== 0) {
  throw new Error('unexpected canonical taxonomy authority')
}
const types = snapshot.types.filter(row => row.inputKind === 'skills')
const byTypeId = new Map(types.map(row => [row.typeId, row]))
const joins = new Map(snapshot.skillGroupJoins.map(row => [row.typeId, row]))
const byGroupId = new Map(snapshot.groups.map(row => [row.groupId, row]))
if (skills.length !== 505 || new Set(skills.map(row => row.typeId)).size !== 505 ||
    types.length !== 505 || byTypeId.size !== 505 || snapshot.skillGroupJoins.length !== 505 || joins.size !== 505 ||
    byGroupId.size !== snapshot.groups.length) throw new Error('skill group exact join coverage mismatch')
const buckets = new Map()
for (const skill of skills) {
  const row = byTypeId.get(skill.typeId), join = joins.get(skill.typeId)
  const group = byGroupId.get(join?.groupId)
  if (!row || !join || row.disposition !== 'found' || join.disposition !== 'found' ||
      !row.groupId.present || row.groupId.value !== join.groupId ||
      !row.categoryId.present || row.categoryId.value !== join.categoryId || join.categoryId !== 16 || group?.categoryId !== 16) {
    throw new Error(`invalid native skill group join: ${skill.typeId}`)
  }
  for (const locale of locales) {
    const source = group.provenance.fields[`names.${locale}`]
    if (group.namePresence[locale] !== Object.hasOwn(group.names, locale) ||
        typeof group.namePresence[locale] !== 'boolean' ||
        group.namePresence[locale] && typeof group.names[locale] !== 'string' ||
        source.present !== group.namePresence[locale] || source.member !== 'groups.jsonl' || source.jsonPointer !== `/name/${locale}`) {
      throw new Error(`invalid group source locale: ${join.groupId}/${locale}`)
    }
  }
  const members = buckets.get(skill.group) ?? []
  members.push({ typeId: skill.typeId, groupId: join.groupId })
  buckets.set(skill.group, members)
}
if (JSON.stringify([...buckets.keys()]) !== JSON.stringify(dispositions.map(([key]) => key))) {
  throw new Error('raw skill bucket coverage/order mismatch')
}
const namesByBucket = {}
let eligibleMembers = 0
for (const [key, expected, status] of dispositions) {
  const members = buckets.get(key)
  const counts = new Map()
  for (const member of members) counts.set(member.groupId, (counts.get(member.groupId) ?? 0) + 1)
  if (JSON.stringify([...counts].sort(([a], [b]) => a - b)) !== JSON.stringify(expected)) {
    throw new Error(`raw skill bucket native membership mismatch: ${key}`)
  }
  if (status === 'mixed') {
    if (members.find(member => member.typeId === 62453)?.groupId !== 258 ||
        members.some(member => member.typeId !== 62453 && member.groupId !== 1218)) {
      throw new Error('resource processing mixed disposition mismatch')
    }
    continue // No majority/first-member label or invented union translation.
  }
  const group = byGroupId.get(expected[0][0]) // Validated whole-bucket join, never a representative member.
  if (status === 'zh-conflict') {
    if (group.names.zh !== '舰队支援' || group.names.zh === key) throw new Error('fleet support conflict disposition mismatch')
    continue // Genuinely mapless in every locale until separately resolved.
  }
  if (group.names.zh !== key) throw new Error(`canonical group label discrepancy: ${key}`)
  const names = {}
  for (const locale of locales) {
    // Missing stays omitted, explicit empty stays empty; fallback/OpenCC belong at display.
    if (group.namePresence[locale]) names[locale] = group.names[locale]
  }
  namesByBucket[key] = names
  eligibleMembers += members.length
}
if (buckets.size !== 24 || Object.keys(namesByBucket).length !== 22 || eligibleMembers !== 450) {
  throw new Error('eligible skill group projection coverage mismatch')
}
const companion = { sourceContentSha256: contentSha256, canonicalSkillsSha256: skillSha256, namesByBucket }
const encoded = `${JSON.stringify(companion, null, 2)}\n`
const output = values.output ?? new URL('src/lib/characters/skill-group-names.dev.json', root)
if (values.check) {
  if (lf(readFileSync(output, 'utf8')) !== encoded) throw new Error('skill group companion differs from deterministic projection')
} else writeFileSync(output, encoded, 'utf8')
console.log(JSON.stringify({ checked: !!values.check, skills: skills.length, buckets: buckets.size,
  eligibleBuckets: Object.keys(namesByBucket).length, eligibleMembers, bytes: Buffer.byteLength(encoded), sha256: hash(encoded) }))
