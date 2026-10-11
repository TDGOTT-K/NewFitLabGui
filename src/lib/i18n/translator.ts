/// <reference types="vite/client" />
import source from './locales/source.json'
import traditional from './locales/zh-TW.json'
import en from './locales/en.json'
import ja from './locales/ja.json'
import de from './locales/de.json'
import ru from './locales/ru.json'
import fr from './locales/fr.json'
import legacyAliases from './locales/legacy-aliases.json'
import publicTerms from './locales/game-terms.json'
import guiEnglish from './locales/gui-en.json'
import guiDevelopmentEnglish from './locales/gui-dev-en.json'
import { toTraditional } from './vendor/opencc.js'

export const languages = {
  'zh-CN': '简体中文', 'zh-TW': '繁體中文', en: 'English', ja: '日本語',
  de: 'Deutsch', ru: 'Русский', fr: 'Français',
} as const
export type Language = keyof typeof languages
export type Parameters = Readonly<Record<string, string | number>>
export type LocalizedData = Readonly<Partial<Record<Language | 'zh', string>>>
type Dictionary = Readonly<Record<string, string>>
const tables: Record<Language, Dictionary> = { 'zh-CN': source, 'zh-TW': traditional, en, ja, de, ru, fr }
const aliases: Dictionary = legacyAliases
const gui: Dictionary = { ...guiEnglish, ...(import.meta.env.DEV ? guiDevelopmentEnglish : {}) }
// Match the existing catalog boundary: production obtains identities from the Host,
// never from the legacy public display fixture. UI dictionaries still ship in all builds.
const terms: Readonly<Record<string, LocalizedData>> = import.meta.env.DEV ? publicTerms : {}
const own = <T>(map: Readonly<Record<string, T>>, key: string): T | undefined => Object.hasOwn(map, key) ? map[key] : undefined
const bundles = new Map<Language, { map: Dictionary; pattern: RegExp | null }>()
const missing = new Set<string>()
export const missingTranslations = () => [...missing]

export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && Object.hasOwn(languages, value)
}
export function systemLanguage(value = 'zh-CN'): Language {
  if (/^zh-(TW|HK|MO|Hant)/i.test(value)) return 'zh-TW'
  if (value.startsWith('zh')) return 'zh-CN'
  return (['ja', 'de', 'ru', 'fr'] as const).find(code => value.startsWith(code)) ?? 'en'
}
export function readLanguage(storage: Pick<Storage, 'getItem'> | undefined, system?: string): Language {
  try {
    const saved = storage?.getItem('fitlab-language')
    if (isLanguage(saved)) return saved
  } catch { /* Optional appearance storage is not personal save storage. */ }
  return systemLanguage(system)
}

function bundle(locale: Language) {
  const cached = bundles.get(locale)
  if (cached) return cached
  const map: Record<string, string> = Object.create(null) as Record<string, string>
  for (const [label, translations] of Object.entries(terms)) {
    map[label] = locale === 'zh-TW' ? toTraditional(label) : translations[locale] || translations.en || label
  }
  Object.assign(map, locale === 'zh-CN' ? {} : tables.en, tables[locale])
  for (const [label, key] of Object.entries(aliases)) {
    map[label] = own(tables[locale], key) || own(tables.en, key) || own(source, key) || label
  }
  if (locale !== 'zh-TW') {
    for (const [label, english] of Object.entries(gui)) if (!own(map, label)) map[label] = english
  }
  const keys = Object.keys({ ...tables.en, ...tables[locale], ...aliases, ...gui })
    .filter(key => key && /[\u3400-\u9fff]/.test(key)).sort((a, b) => b.length - a.length)
  const result = { map, pattern: keys.length ? new RegExp(keys.map(key => key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g') : null }
  bundles.set(locale, result)
  return result
}

/** Raw UI copy, never a user-authored name/tag/note or canonical model value. */
export function translateFor(locale: Language, value: unknown): string {
  if (value == null) return ''
  const text = String(value)
  const semantic = own(source, text)
  if (semantic && semantic !== text) return own(tables[locale], text) || own(tables.en, text) || semantic
  if (locale === 'zh-CN') return text
  const b = bundle(locale)
  const official = own(terms, text.trim())
  const exact = official ? locale === 'zh-TW' ? toTraditional(text.trim()) : official[locale] || official.en
    : own(b.map, text) ?? own(b.map, text.trim())
  const replacePhrases = (part: string) => b.pattern ? part.replace(b.pattern, key => b.map[key] ?? key) : part
  const result = exact != null ? text.replace(text.trim(), () => exact)
    : text.split(/(「[^」]*」)/g).map(part => part.startsWith('「') ? part : replacePhrases(part)).join('')
  return locale === 'zh-TW' ? result.split(/(「[^」]*」)/g)
    .map(part => part.startsWith('「') ? part : toTraditional(part)).join('') : result
}

export function t(locale: Language, key: string, params: Parameters = {}): string {
  key = own(aliases, key) || key
  if (typeof params.count === 'number' && Number.isFinite(params.count)) {
    const variant = key + '.' + new Intl.PluralRules(locale).select(params.count)
    if (own(source, variant)) key = variant
  }
  const semantic = own(source, key)
  if (!semantic && /^[a-z]+(?:\.[a-zA-Z0-9]+)+$/.test(key)) {
    missing.add(locale + ':' + key)
    return own(tables[locale], 'common.translationUnavailable') || en['common.translationUnavailable'] || '不可用'
  }
  const template = semantic && key !== semantic
    ? own(tables[locale], key) || own(tables.en, key) || semantic : translateFor(locale, key)
  if (semantic && key !== semantic && !own(tables[locale], key)) missing.add(locale + ':' + key)
  // One pass: parameters are opaque, including braces, dollar signs and UI dictionary words.
  return template.replace(/\{(\w+)\}/g, (match: string, name: string) => {
    const value = own(params, name)
    return value === undefined ? match : name === 'count' && typeof value === 'number'
      ? new Intl.NumberFormat(locale).format(value) : String(value)
  })
}

export function localizeData(value: string | LocalizedData | undefined, locale: Language): string {
  if (typeof value === 'string') return value
  if (!value) return ''
  return locale === 'zh-TW' ? toTraditional(value.zh || value.en || '')
    : value[locale === 'zh-CN' ? 'zh' : locale] || value.en || value.zh || ''
}

/** Catalog-provided names first; unknown identities do not gain invented translations. */
export function gameName(name: string, english: string, locale: Language): string {
  const official = own(terms, name)
  if (locale === 'zh-CN') return name || english
  if (locale === 'zh-TW') return toTraditional(name || english)
  return official?.[locale] || official?.en || english || name
}
export function matchesName(name: string, english: string, query: string): boolean {
  const q = query.toLocaleLowerCase()
  return [name, english, toTraditional(name), ...Object.values(own(terms, name) ?? {})]
    .some(value => value?.toLocaleLowerCase().includes(q))
}
