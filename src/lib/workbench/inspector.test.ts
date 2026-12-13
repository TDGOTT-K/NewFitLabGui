import { describe, expect, it } from 'vitest'
import fixture from '../../../reference/fixture.json'
import { MockEngineClient, UnavailableEngineClient, type EngineClient } from '../engine/client'
import { evaluateInspector, formatFitIssue } from './inspector'
import { emptyFitting, engineInput } from './fitting'
import type { FitResult } from '../engine/types'
import { HostClientError } from '../engine/host-contract'
import { languages } from '../i18n/languages'
import { renderMessage, t } from '../i18n/keyed/messages'
import { stat } from './stats'

const inspectorFixtureInput = () => engineInput(emptyFitting(fixture.fits[0]!.shipId))

it.each(Object.keys(languages) as (keyof typeof languages)[])('localizes ship-scope diagnostics without rewriting Host fields in %s', locale => {
  const issue = { severity: 'warning' as const, path: null, code: 'HOST_WARNING', message: '設定 {path} <b>$&' }
  expect(formatFitIssue(locale, issue)).toBe(t(locale, 'fit.issue', {
    severity: t(locale, 'fit.warning'), path: t(locale, 'inspector.ship'), code: issue.code, message: issue.message,
  }))
  const path = 'med:0/charge'
  expect(formatFitIssue(locale, { ...issue, path, severity: 'error' })).toBe(t(locale, 'fit.issue', {
    severity: t(locale, 'fit.error'), path, code: issue.code, message: issue.message,
  }))
})

describe('inspector evaluation boundary', () => {
  it('uses the fixed empty fit and no-skill profile, not invented game attributes', () => {
    expect(inspectorFixtureInput()).toEqual({ hullTypeId: fixture.fits[0]!.shipId,
      modules: [], drones: [], implants: [], boosters: [], skills: { levels: {}, defaultLevel: 0 }, cargo: [] })
  })

  it.each([new MockEngineClient(), new UnavailableEngineClient()])('keeps disconnected client results unavailable', async client => {
    expect(await evaluateInspector(client, inspectorFixtureInput())).toEqual({ status: 'unavailable', result: null })
  })

  it('does not invent zero resources for an empty response', async () => {
    const client: EngineClient = { evaluateFit: async () => ({ items: { hull: {} }, stats: {}, issues: [] }) }
    expect(await evaluateInspector(client, inspectorFixtureInput())).toEqual({ status: 'unavailable', result: null })
  })

  it('retains source and unsupported details without treating them as available readings', async () => {
    for (const details of [{ engineVersion: 'synthetic' }, { dataBuild: 0 }, { unsupported: ['cap.stability'] }]) {
      const result = { items: {}, stats: {}, issues: [], ...details }
      expect(await evaluateInspector({ evaluateFit: async () => result }, inspectorFixtureInput()))
        .toEqual({ status: 'unavailable', result })
    }
  })

  it('does not leak transport errors, but preserves physical fitting diagnostics and partial results', async () => {
    const client: EngineClient = { evaluateFit: async () => { throw new Error('private transport detail') } }
    expect(await evaluateInspector(client, inspectorFixtureInput())).toEqual({ status: 'unavailable', result: null,
      error: { key: 'inspector.evaluationFailed', params: {} } })
    client.evaluateFit = async () => ({ items: { hull: { 48: 123 } }, stats: {},
      issues: [{ severity: 'error', code: 'FAILURE', path: null, message: 'private detail' }] })
    expect(await evaluateInspector(client, inspectorFixtureInput())).toMatchObject({ status: 'received', result: { issues: [{ path: null, severity: 'error' }] } })
  })

  it('passes only FitInput to EngineClient and isolates input from mutations', async () => {
    const input = inspectorFixtureInput()
    const client: EngineClient = { async evaluateFit(request) {
      expect(request).toEqual(input)
      expect(request).not.toBe(input)
      request.hullTypeId = 999
      return { items: {}, stats: {}, issues: [] }
    } }
    await evaluateInspector(client, input)
    expect(input).toEqual(inspectorFixtureInput())
  })

  it('surfaces Host failure codes without private process paths or stderr', async () => {
    const client: EngineClient = { evaluateFit: async () => {
      throw new HostClientError('ENGINE_EXIT', 'private path and stderr')
    } }
    const result = await evaluateInspector(client, inspectorFixtureInput())
    expect(result.status).toBe('unavailable')
    expect(result.error).toEqual({ key: 'inspector.engineDisconnected', params: { code: 'ENGINE_EXIT' } })
    expect(JSON.stringify(result.error)).not.toContain('private')
    expect(result.result).toBeNull()
  })

  it('preserves supplied zero values without claiming normal numeric rendering accepted', async () => {
    const result: FitResult = { items: { hull: { 48: 0 } }, stats: { 'dps.total': 0 }, issues: [] }
    const client: EngineClient = { evaluateFit: async () => result }
    expect(await evaluateInspector(client, inspectorFixtureInput())).toEqual({ status: 'received', result })
    expect(result.stats['missing']).toBeUndefined()
  })

  it.each([
    ['ENGINE_START', 'inspector.engineStart', 'ENGINE_START'],
    ['ENGINE_EXIT', 'inspector.engineDisconnected', 'ENGINE_EXIT'],
    ['ENGINE_EOF', 'inspector.engineDisconnected', 'ENGINE_EOF'],
    ['ENGINE_CLOSED', 'inspector.engineDisconnected', 'ENGINE_CLOSED'],
    ['ENGINE_TIMEOUT', 'inspector.engineTimeout', 'ENGINE_TIMEOUT'],
    ['ENGINE_PROTOCOL', 'inspector.engineInvalid', 'ENGINE_PROTOCOL'],
    ['ENGINE_SCHEMA', 'inspector.engineInvalid', 'ENGINE_SCHEMA'],
    [-32602, 'inspector.engineRejected', '-32602'],
    [0, 'inspector.engineRejected', '0'],
    ['ENGINE_CUSTOM', 'inspector.engineConnectionFailed', 'ENGINE_CUSTOM'],
    ['private/path {code}', 'inspector.engineConnectionFailed', 'ENGINE_FAILURE'],
    ['', 'inspector.engineConnectionFailed', 'ENGINE_FAILURE'],
    ['engine_timeout', 'inspector.engineConnectionFailed', 'ENGINE_FAILURE'],
  ])('retains only the existing safe code policy for %s', async (code, key, safeCode) => {
    const client: EngineClient = { evaluateFit: async () => {
      throw new HostClientError(code, 'private stderr and path', { secret: 'private provider data' })
    } }
    const result = await evaluateInspector(client, inspectorFixtureInput())
    expect(result).toEqual({ status: 'unavailable', result: null, error: { key, params: { code: safeCode } } })
    for (const locale of Object.keys(languages) as (keyof typeof languages)[]) {
      expect(renderMessage(locale, result.error!)).toContain(safeCode)
      expect(renderMessage(locale, result.error!)).not.toMatch(/private|stderr|secret/)
    }
  })

  it.each([new Error('private/path'), { code: 'ENGINE_EXIT', message: 'private provider' }, 'private', null])
  ('unknown failures use generic typed copy, not arbitrary error properties', async cause => {
    const client: EngineClient = { evaluateFit: async () => { throw cause } }
    expect(await evaluateInspector(client, inspectorFixtureInput())).toEqual({ status: 'unavailable', result: null,
      error: { key: 'inspector.evaluationFailed', params: {} } })
  })

  it('preserves partial issues, unsupported metadata, missing stats and supplied zero without altering input', async () => {
    const input = inspectorFixtureInput(), original = structuredClone(input)
    const result: FitResult = { items: { hull: { 48: 0 } }, stats: { 'cpu.used': 0, 'cap.stability': 123 },
      unsupported: ['cap.stability'], issues: [{ severity: 'warning', code: 'OPAQUE', path: null, message: '設定 {name} <b>$&' }] }
    const client: EngineClient = { evaluateFit: async request => { request.modules.push({ rack: 'high', index: 0, typeId: 42, state: 'online' }); return result } }
    const evaluation = await evaluateInspector(client, input)
    expect(evaluation).toEqual({ status: 'received', result })
    expect(evaluation.result).toBe(result)
    expect(input).toEqual(original)
    expect(stat(evaluation.result, 'cpu.used')).toBe(0)
    expect(stat(evaluation.result, 'cpu.total')).toBeUndefined()
    expect(stat(evaluation.result, 'cap.stability')).toBeUndefined()
    const issuesOnly: FitResult = { items: {}, stats: {}, issues: result.issues }
    expect(await evaluateInspector({ evaluateFit: async () => issuesOnly }, input)).toEqual({ status: 'unavailable', result: issuesOnly })
  })
})
