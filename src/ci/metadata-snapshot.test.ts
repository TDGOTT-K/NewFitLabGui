import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const snapshotPath = fileURLToPath(new URL('../../tools/catalog/metadata-snapshot.json', import.meta.url))
const generatorPath = fileURLToPath(new URL('../../tools/catalog/generate-metadata-snapshot.mjs', import.meta.url))
const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8')) as {
  packaging: { runtimeImported: boolean; devOnly: boolean; shipped: boolean }
  coverage: { unionRows: number; groupRows: number; categoryRows: number; skillJoinRows: number }
  types: Array<{ typeId: number; inputKind: string; namePresence: Record<string, boolean>; names: Record<string, string> }>
  groups: unknown[]
  categories: unknown[]
  skillGroupJoins: unknown[]
  discrepancies: Array<{ kind: string }>
  taxonomyBridge: { authorityAssignments: number }
}

describe('passive metadata snapshot', () => {
  it('passes the deterministic generator validator without runtime packaging', () => {
    const result = JSON.parse(execFileSync(process.execPath, [generatorPath, '--check', snapshotPath], { encoding: 'utf8' })) as { checked: boolean }
    expect(result.checked).toBe(true)
    expect(snapshot.packaging).toEqual({
      runtimeImported: false,
      devOnly: true,
      shipped: false,
      path: 'tools/catalog/metadata-snapshot.json',
      note: 'Passive preparation artifact. Consumer migration and packaging are separately scoped.',
    })
  })

  it('rejects a content change even when structural coverage remains valid', () => {
    const directory = mkdtempSync(join(tmpdir(), 'newfitlabgui-metadata-'))
    const tamperedPath = join(directory, 'metadata-snapshot.json')
    try {
      const tampered = structuredClone(snapshot)
      const firstType = tampered.types.at(0)
      if (!firstType) throw new Error('snapshot has no types')
      firstType.names.en = `${firstType.names.en} (tampered)`
      writeFileSync(tamperedPath, `${JSON.stringify(tampered, null, 2)}\n`, 'utf8')
      expect(() => execFileSync(process.execPath, [generatorPath, '--check', tamperedPath], { encoding: 'utf8' })).toThrow(
        /snapshot content integrity mismatch/
      )
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('preserves the complete union, stable joins, and source locale states', () => {
    expect(snapshot.coverage).toMatchObject({ unionRows: 6002, groupRows: 299, categoryRows: 5, skillJoinRows: 505 })
    expect(new Set(snapshot.types.map(row => row.typeId)).size).toBe(6002)
    expect(snapshot.types.filter(row => row.inputKind === 'hulls')).toHaveLength(412)
    expect(snapshot.types.filter(row => row.inputKind === 'equipment')).toHaveLength(5085)
    expect(snapshot.types.filter(row => row.inputKind === 'skills')).toHaveLength(505)
    expect(snapshot.groups).toHaveLength(299)
    expect(snapshot.categories).toHaveLength(5)
    expect(snapshot.skillGroupJoins).toHaveLength(505)
    expect(snapshot.taxonomyBridge.authorityAssignments).toBe(0)
    expect(snapshot.discrepancies.filter(row => row.kind === 'immutable-zh-reference')).toHaveLength(5)
    expect(snapshot.discrepancies.filter(row => row.kind === 'missing-locale')).toHaveLength(10)

    for (const typeId of [84992, 84993]) {
      const row = snapshot.types.find(candidate => candidate.typeId === typeId)
      expect(row?.namePresence).toEqual({ en: true, zh: false, ja: false, de: false, ru: false, fr: false })
      expect(row?.names).toEqual(expect.objectContaining({ en: expect.any(String) }))
      expect(Object.keys(row?.names ?? {})).toEqual(['en'])
    }
  })
})
