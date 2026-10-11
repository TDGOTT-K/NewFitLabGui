import { describe, expect, it } from 'vitest'
import fixture from '../../../reference/fixture.json'
import { MockEngineClient, UnavailableEngineClient, type EngineClient } from '../engine/client'
import { evaluateInspector } from './inspector'
import { emptyFitting, engineInput } from './fitting'
import type { FitResult } from '../engine/types'
import { HostClientError } from '../engine/host-contract'

const inspectorFixtureInput = () => engineInput(emptyFitting(fixture.fits[0]!.shipId))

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

  it('does not leak transport errors, but preserves physical fitting diagnostics and partial results', async () => {
    const client: EngineClient = { evaluateFit: async () => { throw new Error('private transport detail') } }
    expect(await evaluateInspector(client, inspectorFixtureInput())).toEqual({ status: 'unavailable', result: null })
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
    expect(result.error).toContain('ENGINE_EXIT')
    expect(result.error).not.toContain('private')
    expect(result.result).toBeNull()
  })

  it('preserves supplied zero values without claiming normal numeric rendering accepted', async () => {
    const result: FitResult = { items: { hull: { 48: 0 } }, stats: { 'dps.total': 0 }, issues: [] }
    const client: EngineClient = { evaluateFit: async () => result }
    expect(await evaluateInspector(client, inspectorFixtureInput())).toEqual({ status: 'received', result })
    expect(result.stats['missing']).toBeUndefined()
  })
})
