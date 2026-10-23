import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import companion from '../lib/characters/skill-names.dev.json'
import canonical from '../lib/characters/display-skills.json'
import type { HostNames } from '../lib/catalog/metadata'
import { matchesOfficialName, officialName } from '../lib/catalog/localization'

const path = (value: string) => fileURLToPath(new URL(value, import.meta.url))
const generator = path('../../tools/catalog/generate-skill-names.mjs')
const snapshotPath = path('../../tools/catalog/metadata-snapshot.json')
const canonicalPath = path('../lib/characters/display-skills.json')
const companionPath = path('../lib/characters/skill-names.dev.json')
const run = (...args: string[]) => execFileSync(process.execPath, [generator, ...args], { encoding: 'utf8', stdio: 'pipe' })
const lf = (value: string) => value.replace(/\r\n/g, '\n')

describe('DEV skill type-name projection', () => {
  it('is the exact names-only 505-ID projection, with source presence and canonical identity preserved', () => {
    const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8')) as {
      types: Array<{ typeId: number; inputKind: string; names: HostNames; namePresence: Record<string, boolean> }>
    }
    const rows = snapshot.types.filter(row => row.inputKind === 'skills')
    expect(Object.keys(companion)).toEqual(['sourceContentSha256', 'skillIdSetSha256', 'namesByTypeId'])
    expect(Object.keys(companion.namesByTypeId).map(Number)).toEqual(rows.map(row => row.typeId))
    expect(rows).toHaveLength(505)
    const canonicalById = new Map(canonical.map(row => [row.typeId, row]))
    for (const row of rows) {
      const names = companion.namesByTypeId[String(row.typeId) as keyof typeof companion.namesByTypeId]
      expect(names).toEqual(row.names)
      expect(Object.keys(names)).toEqual(['en', 'zh', 'ja', 'de', 'ru', 'fr'])
      for (const locale of Object.keys(row.namePresence)) expect(Object.hasOwn(names, locale)).toBe(row.namePresence[locale])
      expect(names.zh).toBe(canonicalById.get(row.typeId)?.name)
      expect(names.en).toBe(canonicalById.get(row.typeId)?.englishName)
    }
    expect(JSON.parse(run('--check'))).toMatchObject({ checked: true, rows: 505 })
  })

  it('regenerates byte-identically with LF and CRLF canonical/snapshot checkouts', () => {
    const directory = mkdtempSync(join(tmpdir(), 'newfitlabgui-skill-names-'))
    try {
      const skills = join(directory, 'skills.json'), snapshot = join(directory, 'snapshot.json'), output = join(directory, 'names.json')
      const canonicalBytes = lf(readFileSync(canonicalPath, 'utf8')), source = lf(readFileSync(snapshotPath, 'utf8'))
      for (const newline of ['\n', '\r\n']) {
        writeFileSync(skills, canonicalBytes.replace(/\n/g, newline))
        writeFileSync(snapshot, source.replace(/\n/g, newline))
        run('--skills', skills, '--snapshot', snapshot, '--output', output)
        expect(readFileSync(output, 'utf8')).toBe(lf(readFileSync(companionPath, 'utf8')))
      }
    } finally { rmSync(directory, { recursive: true, force: true }) }
  })

  it('rejects changed snapshot names, missing source locale and duplicate source IDs', () => {
    const directory = mkdtempSync(join(tmpdir(), 'newfitlabgui-skill-integrity-'))
    try {
      const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'))
      const target = snapshot.types.find((row: { inputKind: string }) => row.inputKind === 'skills')
      for (const alter of [
        (row: typeof target) => { row.names.en += ' tampered' },
        (row: typeof target) => { delete row.names.ja; row.namePresence.ja = false },
        (row: typeof target) => { row.typeId = snapshot.types[0].typeId },
      ]) {
        const altered = structuredClone(snapshot)
        alter(altered.types.find((row: { inputKind: string }) => row.inputKind === 'skills'))
        const input = join(directory, 'snapshot.json')
        writeFileSync(input, JSON.stringify(altered))
        expect(() => run('--snapshot', input, '--check')).toThrow(/snapshot integrity mismatch/)
      }
    } finally { rmSync(directory, { recursive: true, force: true }) }
  })

  it('rejects missing/extra/duplicate canonical IDs, canonical text changes and companion tampering', () => {
    const directory = mkdtempSync(join(tmpdir(), 'newfitlabgui-skill-membership-'))
    try {
      const skills = join(directory, 'skills.json'), output = join(directory, 'names.json')
      for (const altered of [canonical.slice(1), [...canonical, canonical[0]], [...canonical.slice(1), canonical[1]],
        canonical.map((row, index) => index ? row : { ...row, name: row.name + ' changed' })]) {
        writeFileSync(skills, JSON.stringify(altered))
        expect(() => run('--skills', skills, '--check')).toThrow(/canonical skill input integrity mismatch/)
      }
      const altered = structuredClone(companion)
      altered.namesByTypeId['2403'].fr += ' changed'
      writeFileSync(output, JSON.stringify(altered))
      expect(() => run('--output', output, '--check')).toThrow(/differs from deterministic projection/)
    } finally { rmSync(directory, { recursive: true, force: true }) }
  })

  it('keeps missing/empty/English/OpenCC semantics at the existing consumer helper boundary', () => {
    expect(officialName({ en: 'Advanced Planetology', ja: '' }, 'ja', 'Declared')).toBe('')
    expect(officialName({ en: 'Advanced Planetology' }, 'fr', 'Declared')).toBe('Advanced Planetology')
    expect(officialName({ zh: '高级行星学' }, 'fr', 'Declared')).toBe('Declared')
    expect(officialName({ zh: '高级行星学' }, 'zh-TW')).toBe('高級行星學')
    expect(matchesOfficialName({ zh: '高级行星学' }, 'Advanced Planetology', '高級行星學')).toBe(true)
    expect(matchesOfficialName({ zh: '高级行星学' }, 'Advanced Planetology', '級行星', true)).toBe(false)
    expect(matchesOfficialName({ en: 'English 级' }, 'English 级', 'English 級')).toBe(false)
    expect(matchesOfficialName({ ja: '高级行星学' }, 'Declared', '高級行星學')).toBe(false)
  })
})
