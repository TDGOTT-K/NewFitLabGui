import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import companion from '../lib/characters/skill-group-names.dev.json'
import canonical from '../lib/characters/display-skills.json'
import type { HostNames } from '../lib/catalog/metadata'
import { officialName } from '../lib/catalog/localization'

const path = (value: string) => fileURLToPath(new URL(value, import.meta.url))
const generator = path('../../tools/catalog/generate-skill-group-names.mjs')
const snapshotPath = path('../../tools/catalog/metadata-snapshot.json')
const canonicalPath = path('../lib/characters/display-skills.json')
const companionPath = path('../lib/characters/skill-group-names.dev.json')
const run = (...args: string[]) => execFileSync(process.execPath, [generator, ...args], { encoding: 'utf8', stdio: 'pipe' })
const lf = (value: string) => value.replace(/\r\n/g, '\n')
const locales = ['en', 'zh', 'ja', 'de', 'ru', 'fr'] as const

describe('DEV skill group presentation projection', () => {
  it('exhaustively joins all 505 members/24 buckets before projecting exactly 22 equivalent buckets/450 members', () => {
    const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8')) as {
      types: Array<{ inputKind: string; typeId: number; disposition: string; groupId: { present: boolean; value: number }; categoryId: { present: boolean; value: number } }>
      skillGroupJoins: Array<{ typeId: number; disposition: string; groupId: number; categoryId: number }>
      groups: Array<{ groupId: number; categoryId: number; names: HostNames; namePresence: Record<string, boolean>; provenance: { fields: Record<string, { present: boolean; member: string; jsonPointer: string }> } }>
      taxonomyBridge: { status: string; authorityAssignments: number }
    }
    const types = snapshot.types.filter(row => row.inputKind === 'skills')
    const joins = new Map(snapshot.skillGroupJoins.map(row => [row.typeId, row]))
    const byId = new Map(types.map(row => [row.typeId, row]))
    expect(joins.size).toBe(505)
    expect(snapshot.skillGroupJoins).toHaveLength(505)
    expect(types).toHaveLength(505)
    expect([...joins.keys()].sort((a, b) => a - b)).toEqual(canonical.map(row => row.typeId).sort((a, b) => a - b))
    for (const skill of canonical) {
      const row = byId.get(skill.typeId)!, join = joins.get(skill.typeId)!
      expect(row.disposition).toBe('found')
      expect(join).toMatchObject({ disposition: 'found', categoryId: 16 })
      expect(row.groupId).toMatchObject({ present: true, value: join.groupId })
      expect(row.categoryId).toMatchObject({ present: true, value: join.categoryId })
    }
    const buckets = [...new Set(canonical.map(skill => skill.group))]
    expect(buckets).toHaveLength(24)
    const sourceGroups = new Map(snapshot.groups.map(row => [row.groupId, row]))
    const eligible: string[] = [], referenced = new Set<number>()
    let eligibleMembers = 0
    for (const key of buckets) {
      const members = canonical.filter(skill => skill.group === key)
      const ids = [...new Set(members.map(skill => joins.get(skill.typeId)!.groupId))]
      ids.forEach(id => referenced.add(id))
      if (key === '资源处理') {
        expect(members).toHaveLength(36)
        expect(ids.sort((a, b) => a - b)).toEqual([258, 1218])
        expect(members.filter(skill => joins.get(skill.typeId)!.groupId === 258).map(skill => skill.typeId)).toEqual([62453])
        expect(members.filter(skill => joins.get(skill.typeId)!.groupId === 1218)).toHaveLength(35)
        continue
      }
      expect(ids).toHaveLength(1)
      const group = sourceGroups.get(ids[0]!)!
      if (key === '舰队支援理论') {
        expect(members).toHaveLength(19)
        expect(ids).toEqual([258])
        expect(group.names).toMatchObject({ zh: '舰队支援', en: 'Fleet Support' })
        expect(group.names.zh).not.toBe(key)
        continue
      }
      expect(group.names.zh).toBe(key)
      eligible.push(key); eligibleMembers += members.length
      const names = companion.namesByBucket[key as keyof typeof companion.namesByBucket]
      expect(names).toEqual(group.names)
      expect(Object.keys(names)).toEqual(locales)
      for (const locale of locales) expect(Object.hasOwn(names, locale)).toBe(group.namePresence[locale])
      expect(officialName(names, 'zh-CN')).toBe(key)
    }
    expect(referenced.size).toBe(24)
    for (const id of referenced) {
      const group = sourceGroups.get(id)!
      expect(group.categoryId).toBe(16)
      for (const locale of locales) {
        expect(group.namePresence[locale]).toBe(true)
        expect(Object.hasOwn(group.names, locale)).toBe(true)
        expect(typeof group.names[locale]).toBe('string')
        expect(group.names[locale]).not.toBe('')
        expect(group.provenance.fields[`names.${locale}`]).toMatchObject({ present: true, member: 'groups.jsonl', jsonPointer: `/name/${locale}` })
      }
    }
    expect(eligible).toHaveLength(22)
    expect(eligibleMembers).toBe(450)
    expect(Object.keys(companion)).toEqual(['sourceContentSha256', 'canonicalSkillsSha256', 'namesByBucket'])
    expect(Object.keys(companion.namesByBucket)).toEqual(eligible)
    expect(companion.namesByBucket).not.toHaveProperty('资源处理')
    expect(companion.namesByBucket).not.toHaveProperty('舰队支援理论')
    expect(snapshot.taxonomyBridge).toMatchObject({ status: 'not-included', authorityAssignments: 0 })
  })

  it('runs the new generator CLI check through default test/ci discovery', () => {
    expect(JSON.parse(run('--check'))).toMatchObject({ checked: true, skills: 505, buckets: 24, eligibleBuckets: 22, eligibleMembers: 450 })
  })

  it.each([{ name: 'LF', newline: '\n' }, { name: 'CRLF', newline: '\r\n' }])('regenerates byte-identically from $name committed inputs', ({ newline }) => {
    const directory = mkdtempSync(join(tmpdir(), 'newfitlabgui-skill-groups-'))
    try {
      const skills = join(directory, 'skills.json'), snapshot = join(directory, 'snapshot.json'), output = join(directory, 'groups.json')
      writeFileSync(skills, lf(readFileSync(canonicalPath, 'utf8')).replace(/\n/g, newline))
      writeFileSync(snapshot, lf(readFileSync(snapshotPath, 'utf8')).replace(/\n/g, newline))
      run('--skills', skills, '--snapshot', snapshot, '--output', output)
      expect(readFileSync(output, 'utf8')).toBe(lf(readFileSync(companionPath, 'utf8')))
    } finally { rmSync(directory, { recursive: true, force: true }) }
  })

  it.each(['missing join', 'extra join', 'duplicate join', 'mixed member join', 'category', 'group locale presence', 'empty group name', 'group name', 'source presence'] as const)('rejects snapshot %s tampering', change => {
    const directory = mkdtempSync(join(tmpdir(), 'newfitlabgui-skill-group-integrity-'))
    try {
      const altered = JSON.parse(readFileSync(snapshotPath, 'utf8'))
      const group = altered.groups.find((row: { groupId: number }) => row.groupId === 1241)
      if (change === 'missing join') altered.skillGroupJoins.pop()
      if (change === 'extra join') altered.skillGroupJoins.push({ ...altered.skillGroupJoins[0], typeId: 999999 })
      if (change === 'duplicate join') altered.skillGroupJoins[1] = altered.skillGroupJoins[0]
      if (change === 'mixed member join') altered.skillGroupJoins.find((row: { typeId: number }) => row.typeId === 62453).groupId = 1218
      if (change === 'category') group.categoryId = 7
      if (change === 'group locale presence') { delete group.names.ja; group.namePresence.ja = false }
      if (change === 'empty group name') group.names.ja = ''
      if (change === 'group name') group.names.zh += ' tampered'
      if (change === 'source presence') group.provenance.fields['names.ja'].present = false
      const input = join(directory, 'snapshot.json')
      writeFileSync(input, JSON.stringify(altered))
      expect(() => run('--snapshot', input, '--check')).toThrow(/snapshot integrity mismatch/)
    } finally { rmSync(directory, { recursive: true, force: true }) }
  })

  it.each(['missing ID', 'extra ID', 'duplicate ID', 'bucket membership', 'bucket key', 'order'] as const)('rejects canonical %s tampering', change => {
    const directory = mkdtempSync(join(tmpdir(), 'newfitlabgui-skill-group-membership-'))
    try {
      const altered = structuredClone(canonical)
      if (change === 'missing ID') altered.pop()
      if (change === 'extra ID') altered.push({ ...altered[0]!, typeId: 999999 })
      if (change === 'duplicate ID') altered[1] = altered[0]!
      if (change === 'bucket membership') altered.find(row => row.typeId === 62453)!.group = '舰队支援理论'
      if (change === 'bucket key') altered[0]!.group += ' renamed'
      if (change === 'order') altered.reverse()
      const input = join(directory, 'skills.json')
      writeFileSync(input, JSON.stringify(altered))
      expect(() => run('--skills', input, '--check')).toThrow(/canonical skill input integrity mismatch/)
    } finally { rmSync(directory, { recursive: true, force: true }) }
  })

  it.each(['name', 'locale omission', 'excluded bucket', 'extra bucket', 'missing bucket'] as const)('rejects companion %s tampering', change => {
    const directory = mkdtempSync(join(tmpdir(), 'newfitlabgui-skill-group-companion-'))
    try {
      const altered = structuredClone(companion) as { namesByBucket: Record<string, HostNames> }
      const names = altered.namesByBucket['行星管理']!
      if (change === 'name') altered.namesByBucket['行星管理'] = { ...names, fr: names.fr + ' tampered' }
      if (change === 'locale omission') { const { ja: _ja, ...remaining } = names; altered.namesByBucket['行星管理'] = remaining }
      if (change === 'excluded bucket') altered.namesByBucket['资源处理'] = names
      if (change === 'extra bucket') altered.namesByBucket['invented'] = names
      if (change === 'missing bucket') delete altered.namesByBucket['行星管理']
      const output = join(directory, 'groups.json')
      writeFileSync(output, JSON.stringify(altered))
      expect(() => run('--output', output, '--check')).toThrow(/differs from deterministic projection/)
    } finally { rmSync(directory, { recursive: true, force: true }) }
  })

  it('keeps omission, explicit empty, English-only fallback and OpenCC at the existing display seam', () => {
    const names: HostNames = { en: 'Planet Management', zh: '行星管理', ja: '' }
    expect(officialName(names, 'ja')).toBe('')
    expect(officialName(names, 'fr')).toBe('Planet Management')
    expect(officialName({ zh: '行星管理' }, 'fr')).toBeUndefined()
    expect(officialName(names, 'zh-TW')).toBe('行星管理')
    expect(officialName(companion.namesByBucket['飞船操控学'], 'zh-TW')).toBe('飛船操控學')
    expect(Object.hasOwn(names, 'fr')).toBe(false)
    expect(Object.hasOwn(names, 'zh-TW')).toBe(false)
  })
})
