import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { beforeAll, expect, it } from 'vitest'

let record: Record<string, unknown>
beforeAll(() => {
  const result = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-File', resolve('tests/fixtures/owned-process-accounting.ps1')],
    { encoding: 'utf8', timeout: 5000, windowsHide: true })
  expect(result.error).toBeUndefined()
  expect(result.stderr).toBe('')
  expect(result.status).toBe(0)
  record = JSON.parse(result.stdout)
})

it('replays both leaked identities offline: UTC/+08 wall-date comparison misses them; offset comparison includes them', () => {
  expect(record.replay).toEqual({ oldMatches: [], correctedMatches: [60288, 42984], absenceProven: false,
    utc: ['2026-10-20T23:16:44.5145900Z', '2026-10-20T23:16:45.4852100Z'] })
})

it('includes exact UTC/+08 start and end instants, excluding one tick outside either boundary', () => {
  expect(record.boundaries).toMatchObject({ status: 'success', matchingPids: [1, 2], matchingCount: 2, queryComplete: true })
})

it('keeps executable/main filtering scoped even when timestamps match', () => {
  expect(record.filters).toMatchObject({ status: 'success', matchingPids: [60288, 42984], matchingCount: 2 })
})

it.each(['invalidStart', 'invalidEnd', 'invertedBounds', 'offsetlessBound'])(
  'treats %s as unknown without executing the collector', key => {
    expect(record[key]).toMatchObject({ status: 'unknown', reason: 'invalid-time-bound', matchingCount: null, queryComplete: false })
  })

it.each(['invalidCreation', 'offsetlessCreation'])(
  'does not turn %s or partially valid rows into a successful zero count', key => {
    expect(record[key]).toMatchObject({ status: 'unknown', reason: 'invalid-row', matchingCount: null })
  })

it.each(['queryThrows', 'nonTerminatingError', 'queryExitFailure'])(
  'records %s as error even when an empty envelope or shell0 is also returned', key => {
    expect(record[key]).toMatchObject({ status: 'error', reason: 'query-error', matchingCount: null, absenceProven: false })
  })

it.each(['missingOutput', 'incompleteOutput'])(
  'records %s as unknown, not count0 success', key => {
    expect(record[key]).toMatchObject({ status: 'unknown', reason: 'incomplete-query', matchingCount: null, absenceProven: false })
  })

it('distinguishes complete empty output from query failure without claiming live absence', () => {
  expect(record.completeEmpty).toMatchObject({ status: 'success', matchingCount: 0, matchingPids: [], queryComplete: true, absenceProven: false })
})
