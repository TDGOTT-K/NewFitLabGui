import { createRequire } from 'node:module'
import { expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const { selectAnnouncements, createAnnouncements, registerAnnouncementIpc } = require('../../../desktop/announcements.cjs')
const now = Date.parse('2026-11-01T12:00:00Z')
const row = (id: string, more = {}) => ({ id, kind: 'info', title: 'Public fixture', body: '<p>plain text</p>',
  publishedAt: '2026-10-31T12:00:00Z', ...more })
const envelope = (...announcements: unknown[]) => ({ schemaVersion: 1, announcements })

it('admits and sorts only eligible rows, keeps text literal and drops unrelated feed fields', () => {
  expect(selectAnnouncements(envelope(
    row('old', { startup: true }), row('old', { publishedAt: '2026-11-01' }),
    row('new', { kind: 'update', version: '0.0.2', publishedAt: '2026-11-01', url: 'https://example.invalid' }),
    row('same', { kind: 'update', version: '0.0.1' }), row('future', { publishedAt: '2026-11-02' }),
    row('expired', { expiresAt: '2026-11-01T12:00:00Z' }), row('min', { minVersion: '0.1.0' }),
    row('max', { maxVersion: '0.0.1-beta' }), row('bad', { expiresAt: 3 }), null,
  ), '0.0.1', now)).toEqual([
    { id: 'new', kind: 'update', title: 'Public fixture', body: '<p>plain text</p>', publishedAt: Date.parse('2026-11-01'), startup: false },
    { id: 'old', kind: 'info', title: 'Public fixture', body: '<p>plain text</p>', publishedAt: Date.parse('2026-10-31T12:00:00Z'), startup: true },
  ])
  expect(() => selectAnnouncements(envelope(), 'unsupported', now)).toThrow()
  expect(() => selectAnnouncements(envelope(...Array(101).fill(null)), '0.0.1', now)).toThrow()
})

it('shares only in-flight requests and distinguishes empty, malformed, oversized, and transport failure', async () => {
  const fetchFeed = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(envelope()))
    .mockResolvedValueOnce(new Response('{'))
    .mockResolvedValueOnce(new Response('x'.repeat(200_001)))
    .mockResolvedValueOnce(new Response(new ReadableStream({ start: controller => { controller.error(new Error('private stream diagnostic')) } })))
    .mockRejectedValueOnce(new Error('private diagnostic'))
  const refresh = createAnnouncements({ version: '0.0.1', fetchFeed, now: () => now })
  const active = refresh()
  expect(refresh()).toBe(active)
  await expect(active).resolves.toEqual({ status: 'available', items: [] })
  expect(fetchFeed).toHaveBeenCalledTimes(1)
  expect(fetchFeed).toHaveBeenCalledWith('https://imfishman.com/announcements/feed.json', {
    method: 'GET', redirect: 'error', credentials: 'omit', cache: 'no-store', signal: expect.any(AbortSignal),
  })
  await expect(refresh()).resolves.toEqual({ status: 'invalid' })
  await expect(refresh()).resolves.toEqual({ status: 'invalid' })
  await expect(refresh()).resolves.toEqual({ status: 'unavailable' })
  await expect(refresh()).resolves.toEqual({ status: 'unavailable' })
})

it('accepts only the trusted no-argument announcement operation', () => {
  const ipc = { handle: vi.fn() }, refresh = vi.fn(() => ({ status: 'available', items: [] }))
  registerAnnouncementIpc(ipc, refresh, (event: string) => event === 'main')
  const [channel, handler] = ipc.handle.mock.calls[0]!
  expect(channel).toBe('fitlab:announcements')
  expect(handler('other')).toEqual({ status: 'unavailable' })
  expect(handler('main', 'https://example.invalid')).toEqual({ status: 'unavailable' })
  expect(refresh).not.toHaveBeenCalled()
  expect(handler('main')).toEqual({ status: 'available', items: [] })
})
