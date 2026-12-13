import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PlanExplanation, type PlanExplanationView } from './plan-explanation'

type Plan = { id: string }
const a = { id: 'same' }, replacement = { id: 'same' }
let current: PlanExplanationView<Plan> | null
let explanation: PlanExplanation<Plan>

beforeEach(() => {
  vi.useFakeTimers()
  current = null
  explanation = new PlanExplanation(view => { current = view })
})
afterEach(() => {
  explanation.dismiss()
  vi.useRealTimers()
})

it('requires unbroken pointer dwell before locking and does not lock an abandoned preview', () => {
  explanation.enter(a)
  vi.advanceTimersByTime(799)
  expect(current).toEqual({ owner: a, mode: 'preview' })
  explanation.leave(a)
  vi.advanceTimersByTime(800)
  expect(current).toBeNull()

  explanation.enter(a)
  vi.advanceTimersByTime(800)
  expect(current).toEqual({ owner: a, mode: 'locked' })
})

it('grants 120ms to cross a locked panel and retires it after leaving both surfaces', () => {
  explanation.enter(a)
  vi.advanceTimersByTime(800)
  explanation.leave(a)
  vi.advanceTimersByTime(119)
  expect(current?.mode).toBe('locked')
  explanation.cross()
  vi.advanceTimersByTime(120)
  expect(current?.mode).toBe('locked')
  explanation.leave(a)
  vi.advanceTimersByTime(120)
  expect(current).toBeNull()
})

it('does not let a retired owner\'s pending close dismiss a same-ID replacement', () => {
  explanation.enter(a)
  vi.advanceTimersByTime(800)
  expect(current?.mode).toBe('locked')
  explanation.leave(a)
  vi.advanceTimersByTime(60)

  explanation.enter(replacement)
  vi.advanceTimersByTime(60) // The old owner's close would have fired here.
  expect(current?.owner).toBe(replacement)
  expect(current?.mode).toBe('preview')
  vi.advanceTimersByTime(739)
  expect(current?.mode).toBe('preview')
  vi.advanceTimersByTime(1)
  expect(current?.owner).toBe(replacement)
  expect(current?.mode).toBe('locked')
})

it('restarts the 120ms crossing grace on each outside transition after keyboard lock', () => {
  explanation.enter(a)
  vi.advanceTimersByTime(750)
  explanation.focus(a)
  explanation.leave(a)
  vi.advanceTimersByTime(119)
  explanation.cross()
  vi.advanceTimersByTime(800)
  expect(current?.mode).toBe('focus')
  explanation.leave(a)
  vi.advanceTimersByTime(60)
  explanation.leave(a)
  vi.advanceTimersByTime(119)
  expect(current?.mode).toBe('focus')
  vi.advanceTimersByTime(1)
  expect(current).toBeNull()
})

it('locks keyboard focus immediately and retires only the exact published owner', () => {
  explanation.enter(a)
  vi.advanceTimersByTime(799)
  explanation.focus(replacement)
  explanation.leave(a)
  vi.advanceTimersByTime(800)
  expect(current?.owner).toBe(replacement)
  expect(current?.mode).toBe('focus')
  expect(explanation.dismiss()).toBe(true)
  expect(explanation.dismiss()).toBe(false)
  expect(current).toBeNull()
})
