import type { Page } from '@playwright/test'
import { expect, it, vi } from 'vitest'
import { holdStartupModule } from '../../../tests/helpers/desktop-startup'
import { startupQuitTrace } from '../../../tests/helpers/startup-quit-trace'

it('records the real route callback and one release without advancing a held route', async () => {
  let handle!: (route: { continue(): Promise<void> }) => Promise<void>
  const page = {
    route: async (_matches: unknown, handler: typeof handle) => { handle = handler },
    isClosed: () => false,
  } as unknown as Page
  const trace = startupQuitTrace(() => 0)
  const gate = await holdStartupModule(page, 'continue', trace.mark)
  const proceed = vi.fn(async () => {})
  const handling = handle({ continue: proceed })
  await gate.requested
  expect(proceed).not.toHaveBeenCalled()
  gate.release()
  gate.release()
  await handling
  expect(proceed).toHaveBeenCalledTimes(1)
  expect(JSON.parse(trace.diagnostic(undefined)).events.map((event: { phase: string }) => event.phase))
    .toEqual(['route-requested', 'route-release', 'route-continued'])
})

it('preserves route rejection without retaining arbitrary error details', async () => {
  let handle!: (route: { continue(): Promise<void> }) => Promise<void>
  const page = {
    route: async (_matches: unknown, handler: typeof handle) => { handle = handler },
    isClosed: () => false,
  } as unknown as Page
  const trace = startupQuitTrace(() => 0)
  const gate = await holdStartupModule(page, 'continue', trace.mark)
  const error = new Error('synthetic private detail')
  const handling = handle({ continue: async () => { throw error } })
  gate.release()
  await expect(handling).rejects.toBe(error)
  expect(trace.diagnostic(undefined)).toContain('route-error')
  expect(trace.diagnostic(undefined)).not.toContain(error.message)
})

it('bounds the trace, filters unknown messages, and reports actual process state separately', () => {
  let time = 10
  const trace = startupQuitTrace(() => time)
  trace.mainMessage('startup-quit-observed:unexpected payload')
  trace.mainMessage('unrelated diagnostic')
  time = 12
  trace.mainMessage('startup-quit-observed:draft-ready-ipc')
  trace.mainMessage('GUI_SHUTDOWN_FAILED')
  for (let i = 0; i < 35; i++) trace.mainMessage('startup-quit-observed:will-quit-blocked')
  const output = JSON.parse(trace.diagnostic({ exitCode: null, signalCode: 'SIGTERM' }))
  expect(output.events).toHaveLength(32)
  expect(output.events.slice(0, 2)).toEqual([
    { elapsedMs: 2, phase: 'draft-ready-ipc' }, { elapsedMs: 2, phase: 'shutdown-error' },
  ])
  expect(output).toMatchObject({ omitted: 5, exitCode: null, signalCode: 'SIGTERM' })
})
