import { describe, expect, it } from 'vitest'
import { gameName, isLanguage, languages, localizeData, matchesName, missingTranslations,
  readLanguage, systemLanguage, t, translateFor } from './translator'

describe('frozen legacy localization', () => {
  it('retains all seven locale labels and their original settings translations', () => {
    expect(Object.values(languages)).toEqual(['简体中文', '繁體中文', 'English', '日本語', 'Deutsch', 'Русский', 'Français'])
    const expected = ['设置', '設置', 'Settings', '設定', 'Einstellungen', 'Настройки', 'Paramètres']
    Object.keys(languages).forEach((locale, index) => {
      expect(t(locale as keyof typeof languages, 'ui.settings')).toBe(expected[index])
      expect(translateFor(locale as keyof typeof languages, '设置')).toBe(expected[index])
    })
  })
  it('keeps Chinese raw UI copy identical and translates exact phrases, whitespace and aliases', () => {
    expect(translateFor('zh-CN', 'FIT LIBRARY / 装配库')).toBe('FIT LIBRARY / 装配库')
    expect(translateFor('en', ' 装配库 ')).toBe(' Fit library ')
    expect(t('en', '{settings} / {library}', { settings: t('en', '设置'), library: t('en', '装配库') })).toBe('Settings / Fit library')
    expect(t('en', '设置')).toBe(t('en', 'ui.settings'))
    expect(translateFor('zh-TW', '装配库 / 标签')).toBe('裝配庫 / 標籤')
  })
  it('never assembles unknown phrases from unrelated dictionary fragments', () => {
    for (const locale of ['en', 'ja', 'de', 'ru', 'fr'] as const) {
      expect(translateFor(locale, '未知分组信息是新的')).toBe('未知分组信息是新的')
      expect(translateFor(locale, '物品信息分页新增')).toBe('物品信息分页新增')
    }
    expect(translateFor('en', '不，我是来玩游戏的')).toBe('No, I am here to play the game')
    expect(translateFor('en', '物品信息分页')).toBe('Item information tabs')
    expect(translateFor('zh-TW', '未知分组信息是新的「保存设置」')).toBe('未知分組信息是新的「保存设置」')
  })
  it('preserves opaque parameters and quoted user text in every language', () => {
    const name = '保存 {count} · 设置 $& <script>'
    for (const locale of Object.keys(languages) as (keyof typeof languages)[]) {
      expect(t(locale, 'library.deletePrompt', { name })).toContain(name)
      expect(translateFor(locale, '删除「保存 {count} · 设置」？')).toContain('「保存 {count} · 设置」')
    }
    expect(t('en', 'library.deletePrompt')).toContain('{name}')
    expect(t('en', '删除「{name}」？', { name: '」设置「 {count}' })).toContain('」设置「 {count}')
  })
  it('selects plurals and preserves Intl number presentation', () => {
    expect(t('en', 'library.itemCount', { count: 1 })).toBe('1 item')
    expect(t('en', 'library.itemCount', { count: 2 })).toBe('2 items')
    expect(t('ru', 'library.itemCount', { count: 2 })).toBe('2 предмета')
    expect(t('ru', 'library.itemCount', { count: 5 })).toBe('5 предметов')
    expect(t('en', '{count}', { count: 1234.5 })).toBe('1,234.5')
    expect(t('de', '{count}', { count: 1234.5 })).toBe('1.234,5')
  })
  it('uses English/source fallbacks without exposing unknown semantic keys', () => {
    expect(localizeData({ en: 'English fallback' }, 'ja')).toBe('English fallback')
    expect(localizeData({ zh: '源文本' }, 'fr')).toBe('源文本')
    expect(localizeData({ zh: '装配库' }, 'zh-TW')).toBe('裝配庫')
    expect(translateFor('ja', 'unknown protocol token')).toBe('unknown protocol token')
    expect(t('fr', 'unknown.internalKey')).not.toContain('unknown.internalKey')
    expect(missingTranslations()).toContain('fr:unknown.internalKey')
    expect(t('en', 'OUTPUT_EXISTS')).toBe('OUTPUT_EXISTS')
    expect(translateFor('de', '版本暂不可用')).toBe('Version unavailable')
    expect(translateFor('en', '__proto__')).toBe('__proto__')
  })
  it('localizes public display names, searches all translations and preserves unknown names', () => {
    expect(gameName('裂谷级', 'Rifter', 'ja')).toBe('リフター')
    expect(gameName('未提供的名称', 'Host supplied name', 'fr')).toBe('Host supplied name')
    expect(matchesName('裂谷级', 'Rifter', 'リフター')).toBe(true)
    expect(matchesName('裂谷级', 'Rifter', '裂谷級')).toBe(true)
    expect(matchesName('裂谷级', 'Rifter', 'rifter')).toBe(true)
  })
  it('validates preferences, system detection and unavailable storage without extra reads', () => {
    expect(isLanguage('__proto__')).toBe(false)
    expect(isLanguage('constructor')).toBe(false)
    for (const code of ['zh-TW', 'zh-HK', 'zh-MO', 'zh-Hant']) expect(systemLanguage(code)).toBe('zh-TW')
    expect(systemLanguage('zh-SG')).toBe('zh-CN')
    expect(systemLanguage('ja-JP')).toBe('ja')
    expect(systemLanguage('es-ES')).toBe('en')
    const reads: string[] = []
    expect(readLanguage({ getItem: key => { reads.push(key); return 'ru' } }, 'ja-JP')).toBe('ru')
    expect(reads).toEqual(['fitlab-language'])
    expect(readLanguage({ getItem: () => '__proto__' }, 'de-DE')).toBe('de')
    expect(readLanguage({ getItem: () => { throw Error('blocked') } }, 'fr-FR')).toBe('fr')
    expect(readLanguage(undefined)).toBe('zh-CN')
  })
})
