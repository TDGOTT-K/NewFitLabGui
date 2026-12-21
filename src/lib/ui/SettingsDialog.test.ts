import { afterEach, expect, it, vi } from 'vitest'
import { render } from 'svelte/server'
import { version } from '../../../package.json'
import { languages, type Language } from '../i18n/languages'
import { t, type MessageArgs, type MessageKey } from '../i18n/keyed/messages'
import SettingsDialog from './SettingsDialog.svelte'

const preference = vi.hoisted(() => ({ current: 'en' as Language }))
// Bypass browser-only preference initialization; use the actual keyed catalogs.
vi.mock('../settings/language.svelte', async () => {
  const { t, renderMessage } = await import('../i18n/keyed/messages')
  return {
    language: preference,
    languages: (await import('../i18n/languages')).languages,
    t: <K extends MessageKey>(key: K, ...args: MessageArgs<K>) => t(preference.current, key, ...args),
    renderMessage: (message: Parameters<typeof renderMessage>[1]) => renderMessage(preference.current, message),
  }
})
vi.mock('../theme.svelte', () => ({ theme: { light: false } }))
vi.mock('./ProviderSettings.svelte', () => ({ default: () => {} }))

afterEach(() => vi.unstubAllGlobals())

it.each(Object.keys(languages) as Language[])('shows the build version without claiming update discovery in %s', locale => {
  preference.current = locale
  vi.stubGlobal('window', {})
  const { body } = render(SettingsDialog, {
    props: {
      announcementStatus: { key: 'settings.announcements.unavailable', params: {} },
      announcementReadFailed: false,
      viewAnnouncements: () => {},
      viewDownloads: () => {},
    },
  })
  expect(body.match(/<p data-update-version[^>]*>([^<]*)<\/p>/)?.[1])
    .toBe(t(locale, 'settings.updates.currentVersion', { version }))
  expect(body.match(/<p data-update-status[^>]*>([^<]*)<\/p>/)?.[1]).toBe(t(locale, 'settings.updates.unavailable'))
  expect(body).toMatch(/<ul data-update-notes[^>]*><\/ul>/)
  expect(body).toMatch(/<button[^>]*data-update-check[^>]*\bdisabled\b/)
  expect(body).toMatch(/<button(?![^>]*\bdisabled\b)[^>]*data-update-center[^>]*>/)
})
