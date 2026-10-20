import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'

it('replays both leaked identities offline: UTC/+08 wall-date comparison misses them; offset comparison includes them', () => {
  const result = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-File', resolve('tests/fixtures/owned-process-accounting.ps1')],
    { encoding: 'utf8', timeout: 5000, windowsHide: true })
  expect(result.error).toBeUndefined()
  expect(result.stderr).toBe('')
  expect(result.status).toBe(0)
  expect(JSON.parse(result.stdout)).toEqual({ oldMatches: [], correctedMatches: [60288, 42984], absenceProven: false,
    utc: ['2026-10-20T23:16:44.5145900Z', '2026-10-20T23:16:45.4852100Z'] })
})
