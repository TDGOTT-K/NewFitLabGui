import { describe, expect, it } from 'vitest'
import { expectedQuitClickInterruption, type QuitConsentProof } from '../../tests/helpers/quit-consent'

const closed = () => new Error('locator.click: Target page, context or browser has been closed\nCall log:')
const proof = (): QuitConsentProof => ({ choice: 'discard', activations: [{ choice: 'discard', trusted: true, active: true }],
  requests: [{ id: 'synthetic-request', kind: 'quit' }], approvals: ['synthetic-request'],
  closed: true, crashed: false, exitCode: 0, signalCode: null })

describe('terminating consent-click acknowledgement (synthetic evidence only)', () => {
  it('accepts only the exact closed-click error after confirmed matching consent and normal exit', () => {
    expect(expectedQuitClickInterruption(closed(), proof())).toBe(true)
    const saved = proof(); saved.choice = 'save'; saved.activations[0]!.choice = 'save'
    expect(expectedQuitClickInterruption(closed(), saved)).toBe(true)
  })
  it.each([undefined, 'Target page, context or browser has been closed', new Error('locator.click: Timeout 30000ms exceeded.'),
    new Error('page.evaluate: Target page, context or browser has been closed'), new Error('locator.click: Target crashed')])(
    'does not suppress unrelated errors: %s', error => expect(expectedQuitClickInterruption(error, proof())).toBe(false))
  it.each<[string, (value: QuitConsentProof) => void]>([
    ['cancel is not quit consent', value => { value.choice = 'cancel'; value.activations[0]!.choice = 'cancel' }],
    ['no activation', value => { value.activations = [] }],
    ['duplicate activation', value => { value.activations.push(value.activations[0]!) }],
    ['another control', value => { value.activations[0]!.choice = 'save' }],
    ['synthetic click', value => { value.activations[0]!.trusted = false }],
    ['inactive gesture', value => { value.activations[0]!.active = false }],
    ['missing request', value => { value.requests = [] }],
    ['empty identity', value => { value.requests[0]!.id = '' }],
    ['unknown request', value => { value.requests[0]!.kind = 'unknown' }],
    ['duplicate request', value => { value.requests.push(value.requests[0]!) }],
    ['no approval', value => { value.approvals = [] }],
    ['stale approval', value => { value.approvals = ['another-request'] }],
    ['duplicate approval', value => { value.approvals.push('synthetic-request') }],
    ['unconfirmed close', value => { value.closed = false }],
    ['renderer crash', value => { value.crashed = true }],
    ['unconfirmed exit', value => { value.exitCode = null }],
    ['abnormal exit', value => { value.exitCode = 1 }],
    ['signalled exit', value => { value.signalCode = 'SIGTERM' }],
  ])('rejects %s', (_name, mutate) => {
    const value = proof(); mutate(value)
    expect(expectedQuitClickInterruption(closed(), value)).toBe(false)
  })
})
