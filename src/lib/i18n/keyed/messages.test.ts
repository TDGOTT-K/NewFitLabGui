import { describe, expect, it } from 'vitest'
import { catalogs, formatDate, formatNumber, renderMessage, t, type Message } from './messages'
import { formatMessage, parseMessage } from './format.mjs'
import { validateCatalogs } from '../../../../tools/i18n-validation.mjs'
import { inspectKeyedSource } from '../../../../tools/keyed-code-validation.mjs'
import { languages, type Language } from '../translator'
import identity from '../../ui/public-identity.json'

describe('keyed seven-locale foundation', () => {
  it('retains the public copy-name wording, distinct from character and folder name prompts', () => {
    const expected = { 'zh-CN': '副本名称', 'zh-TW': '副本名稱', en: 'Copy name',
      de: 'Name der Kopie', fr: 'Nom de la copie', ja: 'コピーの名前', ru: 'Название копии' }
    for (const locale of Object.keys(expected) as Language[]) {
      expect(t(locale, 'characters.copyName')).toBe(expected[locale])
      expect(t(locale, 'characters.copyName')).not.toBe(t(locale, 'characters.name'))
      expect(t(locale, 'characters.copyName')).not.toBe(t(locale, 'characters.folderName'))
    }
  })
  it('keeps shell/About templates complete and public identities opaque in every locale', () => {
    expect(identity).toEqual({ application: 'EVE FitLab', brandPrefix: 'EVE', brandName: 'FITLAB',
      developer: '深海的鱼', gameId: 'ImFishMan', website: 'https://imfishman.com/', domain: 'imfishman.com',
      email: 'wzx2377951590@gmail.com', emailUrl: 'mailto:wzx2377951590@gmail.com', qqLabel: 'QQ', qq: '2377951590',
      tools: 'GPT-6-Astra', network: 'USDT · TRON（TRC20）', address: 'TYDiRLFWukWdHpiZKQdGLoX7ivH2PFtPBS' })
    const opaque = '<script>设置 {name} $&</script>'
    for (const locale of Object.keys(languages) as Language[]) {
      expect(t(locale, 'shell.documentTitle', { application: identity.application, section: opaque })).toBe(`${identity.application} · ${opaque}`)
      expect(t(locale, 'about.gameId', { name: opaque })).toContain(opaque)
      expect(t(locale, 'about.qr', { name: opaque })).toContain(opaque)
      for (const key of ['about.copied', 'about.copySelected', 'about.externalUnavailable', 'about.gameUnavailable'] as const) {
        const message = { key, params: {} } satisfies Message
        expect(renderMessage(locale, message)).toBe(catalogs[locale][key])
        if (['ja', 'de', 'ru', 'fr'].includes(locale)) expect(renderMessage(locale, message)).not.toBe(catalogs.en[key])
      }
      for (const key of ['window.browserMinimize', 'window.browserMaximize', 'window.browserClose'] as const) {
        expect(t(locale, key)).toBe(catalogs[locale][key])
        expect(t(locale, key)).not.toContain('{')
      }
    }
    expect(t('zh-CN', 'about.qr', { name: identity.developer })).toBe('深海的鱼的 TRON 赞助地址二维码')
    expect(t('zh-CN', 'about.gameId', { name: identity.gameId })).toBe('EVE 游戏 ID · ImFishMan')
    expect(t('fr', 'about.play')).toBe('Non, je suis ici pour jouer')
    expect(t('fr', 'about.externalUnavailable')).toContain('Les liens externes sont indisponibles.')
  })
  it('has complete, nonempty, semantically used catalogs with matching parameters', () => {
    expect(Object.keys(validateCatalogs(catalogs))).toEqual(Object.keys(catalogs['zh-CN']).sort())
    for (const locale of Object.keys(languages) as Language[]) {
      expect(t(locale, 'settings.title')).toBe(catalogs[locale]['settings.title'])
      for (const key of ['catalog.loadMore', 'catalog.loadingMore', 'catalog.moreFailed'] as const) {
        expect(t(locale, key)).toBe(catalogs[locale][key])
      }
      expect(t(locale, 'catalog.loadedItemCount', { count: 2 })).toContain('2')
      expect(t(locale, 'catalog.noLoadedMatches')).toBe(catalogs[locale]['catalog.noLoadedMatches'])
      const message = { key: 'settings.languageSummary', params: { count: 7, name: '保存 {count} $& <script>' } } satisfies Message
      expect(renderMessage(locale, message)).toContain(message.params.name)
      expect(renderMessage(locale, message)).not.toContain('{count, plural')
    }
    expect(t('zh-TW', 'settings.title')).toBe('設定')
    expect(t('zh-TW', 'settings.storage.open')).toBe('在檔案總管中開啟')
  })
  it('selects cardinal plurals including Russian one/few/many/other and French many', () => {
    expect(t('en', 'settings.languageSummary', { count: 1, name: 'English' })).toBe('1 interface language available. Selected: English.')
    expect(t('en', 'settings.languageSummary', { count: 2, name: 'English' })).toContain('2 interface languages')
    for (const [count, noun] of [[1, 'язык'], [2, 'языка'], [5, 'языков'], [1.5, 'языка']] as const) {
      expect(t('ru', 'settings.languageSummary', { count, name: 'Русский' })).toContain(noun + ' интерфейса')
    }
    expect(t('fr', 'settings.languageSummary', { count: 1000000, name: 'Français' })).toContain('langues')
  })
  it('supports ICU exact matches, offsets, ordinals, nesting, quoting and opaque parameters', () => {
    const format = (source: string, params: Record<string, string | number>) => formatMessage(parseMessage(source), 'en', params)
    expect(format('{n, plural, offset:1 =0 {none} one {# guest} other {# guests}}', { n: 0 })).toBe('none')
    expect(format('{n, plural, =1.0 {exact one} other {fallback}}', { n: 1 })).toBe('exact one')
    expect(format('{n, plural, =1.50 {exact decimal} other {fallback}}', { n: 1.5 })).toBe('exact decimal')
    expect(format('{n, plural, =-0 {exact zero} other {fallback}}', { n: 0 })).toBe('exact zero')
    expect(format('{n, plural, =-1.00 {exact negative} other {fallback}}', { n: -1 })).toBe('exact negative')
    expect(() => parseMessage('{n, plural, =1 {first} =1.0 {duplicate} other {fallback}}')).toThrow('Duplicate plural selector')
    expect(format('{n, plural, offset:1 one {# guest} other {# guests}}', { n: 3 })).toBe('2 guests')
    expect(format('{n, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}', { n: 22 })).toBe('22nd')
    expect(format('{n, plural, other {{m, plural, one {# inner} other {# inners}} / # outer}}', { n: 7, m: 2 })).toBe('2 inners / 7 outer')
    expect(format("'{n}' '' {name}", { name: '{n} $& <script>' })).toBe("{n} ' {n} $& <script>")
    expect(format("L'interface : {name}", { name: 'opaque' })).toBe("L'interface : opaque")
    for (const source of ['{x', '{x, number}', '{n, plural, one {only}}', '{n, plural, other {} other {x}}', "'{unclosed"]) {
      expect(() => parseMessage(source)).toThrow()
    }
  })
  it('uses locale-correct Intl numbers and explicit-timezone dates, not calculations', () => {
    const date = Date.UTC(2026, 0, 2, 12)
    for (const locale of Object.keys(languages) as Language[]) {
      expect(formatNumber(locale, 1234.5)).toBe(new Intl.NumberFormat(locale).format(1234.5))
      const options = { dateStyle: 'long', timeZone: 'UTC' } as const
      expect(formatDate(locale, date, options)).toBe(new Intl.DateTimeFormat(locale, options).format(date))
    }
    expect(formatNumber('de', 1234.5)).toBe('1.234,5')
    expect(() => formatNumber('en', NaN)).toThrow()
    expect(() => formatDate('en', new Date(NaN))).toThrow()
  })
  it('fails missing keys, empty values, placeholder mismatch and malformed/missing plurals', () => {
    const clone = () => structuredClone(catalogs) as Record<string, Record<string, string>>
    const missing = clone(); delete missing.en!['settings.title']
    expect(() => validateCatalogs(missing)).toThrow('key set')
    const extra = clone(); extra.en!['settings.phantom'] = 'Unused'
    expect(() => validateCatalogs(extra)).toThrow('key set')
    const empty = clone(); empty.en!['settings.title'] = '  '
    expect(() => validateCatalogs(empty)).toThrow('empty')
    const param = clone(); param.en!['settings.languageSummary'] = '{count, plural, one {#} other {#}} {wrong}'
    expect(() => validateCatalogs(param)).toThrow('parameters differ')
    const plural = clone(); plural.ru!['settings.languageSummary'] = '{count, plural, other {#}} {name}'
    expect(() => validateCatalogs(plural)).toThrow('missing plural')
    const emptyBranch = clone(); emptyBranch.en!['settings.languageSummary'] = '{count, plural, one {} other {#}} {name}'
    expect(() => validateCatalogs(emptyBranch)).toThrow('empty plural branch')
    const kind = clone(); kind.en!['settings.languageSummary'] = '{count} {name}'
    expect(() => validateCatalogs(kind)).toThrow()
  })
  it('rejects wrong runtime parameters even at untyped boundaries', () => {
    const call = t as (locale: Language, key: string, params?: Record<string, string | number>) => string
    expect(() => call('en', 'settings.missing')).toThrow('Unknown message key')
    expect(() => call('en', 'settings.languageSummary')).toThrow('Invalid message parameter')
    expect(() => call('en', 'settings.languageSummary', { count: '7', name: 'English' })).toThrow()
    expect(() => call('en', 'settings.title', { extra: 'bad' })).toThrow('Unexpected')
  })
  it('gates AST key uses, raw migrated copy and new UI while explicitly preserving legacy files', () => {
    const keys = new Set(['settings.title', 'settings.languageSummary'])
    const inspect = (source: string, legacy = false) => inspectKeyedSource('NewArea.svelte', source, keys, legacy)
    const script = '<script lang="ts">import {t} from "../settings/language.svelte";</script>'
    expect(inspect(script + "<p>{t('settings.title')}</p>")).toEqual({ used: ['settings.title'], errors: [] })
    expect(inspect(script + "<!-- t('settings.languageSummary') -->").used).toEqual([])
    expect(inspect(script + "<p>{t('settings.missing')}</p>").errors).toContain('Unknown semantic key: settings.missing')
    expect(inspect(script + '<p>Save</p>').errors.join()).toContain('Raw rendered')
    expect(inspect(script + '<button aria-label="Save" />').errors.join()).toContain('Raw user-facing')
    expect(inspect(script + "<p>{ready ? 'Save' : t('settings.title')}</p>").errors.join()).toContain('Raw rendered')
    expect(inspect(script + "<p>{mode === 'import' ? t('settings.title') : t('settings.title')}</p>").errors).toEqual([])
    expect(inspect(script + "<p>{mode === 'import' ? t('settings.title') : 'Export'}</p>").errors.join()).toContain('Raw rendered')
    expect(inspect(script + "<p>{t('settings.title') + t('settings.title')}</p>").errors.join()).toContain('concatenate')
    expect(inspect(script + "<p>{ready ? '设置' : t('settings.title')}</p>").errors.join()).toContain('CJK')
    expect(inspect(script + "<p>{language.text('设置')}</p>").errors.join()).toContain('Legacy lookup')
    expect(inspect('<script>const label = "设置"</script><p>{label}</p>').errors.join()).toContain('CJK')
    expect(inspect('<p>旧界面原始文本</p>', true).errors).toEqual([])
    expect(inspectKeyedSource('logic.ts', "const error = {key:'settings.title',params:{}} satisfies Message", keys).used).toEqual(['settings.title'])
  })
})

// Compile-time gates; dead code avoids invoking intentionally invalid messages.
if (false) {
  // @ts-expect-error unknown semantic key
  t('en', 'settings.missing')
  // @ts-expect-error missing required parameters
  t('en', 'settings.languageSummary')
  // @ts-expect-error plural count is numeric
  t('en', 'settings.languageSummary', { count: '7', name: 'English' })
  // @ts-expect-error extra placeholder
  t('en', 'settings.languageSummary', { count: 7, name: 'English', extra: 'bad' })
  // @ts-expect-error nonparametric key rejects parameters
  t('en', 'settings.title', { name: 'bad' })
  // @ts-expect-error logic-facing descriptors correlate key and parameters
  const invalid: Message = { key: 'settings.languageSummary', params: {} }
  void invalid
}
