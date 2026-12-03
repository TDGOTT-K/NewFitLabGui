import { expect, it, vi } from 'vitest'
import { ANNOUNCEMENT_READ_KEY, AnnouncementStartupWindow, markDisplayedAnnouncements, readAnnouncementPreference } from './announcements'

it('marks only displayed IDs, reads the current preference and retains the last 300', () => {
  const previous = Array.from({ length: 300 }, (_, i) => `prior-${i}`)
  const storage = { getItem: vi.fn(() => JSON.stringify(previous)), setItem: vi.fn() }
  expect(markDisplayedAnnouncements(storage, ['displayed', 'displayed'])).toEqual({ ok: true, ids: [...previous.slice(1), 'displayed'] })
  expect(storage.getItem).toHaveBeenCalledWith(ANNOUNCEMENT_READ_KEY)
  expect(storage.setItem).toHaveBeenCalledTimes(1)
  expect(storage.setItem).toHaveBeenCalledWith(ANNOUNCEMENT_READ_KEY, JSON.stringify([...previous.slice(1), 'displayed']))
})

it('does not overwrite corrupt bytes or claim a read receipt on denied storage', () => {
  const storage = { getItem: vi.fn(() => '{'), setItem: vi.fn(() => { throw new Error('quota') }) }
  expect(markDisplayedAnnouncements(storage, ['displayed'])).toEqual({ ok: false })
  expect(storage.setItem).not.toHaveBeenCalled()
  storage.getItem.mockReturnValue('[]')
  expect(markDisplayedAnnouncements(storage, ['displayed'])).toEqual({ ok: false })
  expect(readAnnouncementPreference(storage)).toEqual({ ok: true, ids: [] })
  storage.getItem.mockImplementation(() => { throw new Error('denied') })
  expect(readAnnouncementPreference(storage)).toEqual({ ok: false })
})

it('does not revive an interrupted, used, or expired startup window', () => {
  const near = new AnnouncementStartupWindow(20)
  expect(near.take(10_019)).toBe(true)
  expect(near.take(10_019)).toBe(false)
  expect(new AnnouncementStartupWindow(20).take(10_020)).toBe(false)
  const interrupted = new AnnouncementStartupWindow(20)
  interrupted.retire()
  expect(interrupted.take(21)).toBe(false)
})
