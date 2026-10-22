import { describe, expect, it, vi } from 'vitest'
import type { EngineClient } from '../engine/client'
import { HostClientError } from '../engine/host-contract'
import type { FitResult } from '../engine/types'
import { emptyFitting, engineInput } from './fitting'
import { WorkbenchComputation } from './computation.svelte'
import { WorkbenchStore } from './store.svelte'

const input = () => engineInput(emptyFitting(587))
const result = (value: number): FitResult => ({ items: {}, stats: { 'dps.total': value },
  issues: [{ severity: 'warning', code: 'SYNTHETIC', path: 'high:0', message: 'opaque issue' }] })
function deferred() {
  let resolve!: (value: FitResult) => void
  let reject!: (cause: unknown) => void
  const promise = new Promise<FitResult>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

describe('workbench-owned computation', () => {
  it('publishes the same result for every consumer without constructing Inspector', async () => {
    const store = new WorkbenchStore(), expected = result(0)
    await store.computation.update({ input: store.input, client: { evaluateFit: async () => expected } })
    expect(store.computation.inputVersion).toBe(1)
    expect(store.computation.evaluation).toEqual({ status: 'received', result: expected })
    expect(store.evaluation).toBe(store.computation.result)
    expect(store.evaluation).toBe(expected)
    expect(store.evaluation?.issues[0]?.path).toBe('high:0')
    expect(store.evaluation?.stats['cpu.total']).toBeUndefined()
  })

  it.each(['success', 'failure'] as const)('rejects a late %s from an older input version', async outcome => {
    const computation = new WorkbenchComputation(), old = deferred(), current = deferred()
    const client: EngineClient = { evaluateFit: vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise) }
    const first = computation.update({ input: input(), client })
    const nextInput = input(); nextInput.cargo = [{ typeId: 42, quantity: 2 }]
    const second = computation.update({ input: nextInput, client })
    expect(computation.inputVersion).toBe(2)
    expect(computation.evaluation).toBeNull()
    current.resolve(result(222)); await second
    if (outcome === 'success') old.resolve(result(111))
    else old.reject(new Error('private transport text'))
    await first
    expect(computation.result).toEqual(result(222))
    expect(computation.evaluation?.error).toBeUndefined()
  })

  it('client replacement with identical input rejects old success after a newer safe failure', async () => {
    const computation = new WorkbenchComputation(), old = deferred()
    const pending = computation.update({ input: input(), client: { evaluateFit: () => old.promise } })
    await computation.update({ input: input(), client: { evaluateFit: async () => {
      throw new HostClientError('ENGINE_EXIT', 'private path')
    } } })
    old.resolve(result(111)); await pending
    expect(computation.inputVersion).toBe(2)
    expect(computation.evaluation).toEqual({ status: 'unavailable', result: null,
      error: { key: 'inspector.engineDisconnected', params: { code: 'ENGINE_EXIT' } } })
  })

  it('blocks unsupported imports without calling the client and invalidates outstanding results', async () => {
    const computation = new WorkbenchComputation(), old = deferred()
    const evaluateFit = vi.fn(() => old.promise), client = { evaluateFit }
    const pending = computation.update({ input: input(), client })
    const unavailable = { key: 'share.limitFingerprint', params: {} } as const
    await computation.update({ input: input(), client, unavailable })
    old.resolve(result(111)); await pending
    expect(evaluateFit).toHaveBeenCalledTimes(1)
    expect(computation.unavailable).toBe(unavailable)
    expect(computation.evaluation).toEqual({ status: 'unavailable', result: null })
  })

  it('clears published results immediately and prevents an invalidated lifetime from publishing', async () => {
    const computation = new WorkbenchComputation(), old = deferred()
    await computation.update({ input: input(), client: { evaluateFit: async () => result(222) } })
    const pending = computation.update({ input: input(), client: { evaluateFit: () => old.promise } })
    expect(computation.result).toBeNull()
    computation.invalidate()
    old.resolve(result(111)); await pending
    expect(computation.evaluation).toBeNull()
    await computation.update({ input: input(), client: { evaluateFit: async () => result(333) } })
    expect(computation.result).toEqual(result(333))
  })

  it('snapshots input before handing it to the client, preserving partial and unavailable results', async () => {
    const computation = new WorkbenchComputation(), request = input(), original = structuredClone(request)
    await computation.update({ input: request, client: { evaluateFit: async supplied => {
      supplied.skills.defaultLevel = 5
      return { items: {}, stats: {}, issues: result(0).issues }
    } } })
    expect(request).toEqual(original)
    expect(computation.evaluation).toEqual({ status: 'unavailable', result: { items: {}, stats: {}, issues: result(0).issues } })
    await computation.update({ input: request, client: { evaluateFit: async () => ({ items: {}, stats: {}, issues: [] }) } })
    expect(computation.evaluation).toEqual({ status: 'unavailable', result: null })
  })
})
