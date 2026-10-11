export const languages = {
  'zh-CN': '简体中文', 'zh-TW': '繁體中文', en: 'English', ja: '日本語',
  de: 'Deutsch', ru: 'Русский', fr: 'Français',
} as const
export type Language = keyof typeof languages

function isLanguage(value: string | null): value is Language {
  return value !== null && Object.hasOwn(languages, value)
}

function readPreference(): Language {
  try {
    const saved = localStorage.getItem('fitlab-language')
    if (isLanguage(saved)) return saved
  } catch { /* Appearance preferences never require access to personal storage. */ }
  const system = navigator.language
  if (/^zh-(TW|HK|MO|Hant)/i.test(system)) return 'zh-TW'
  if (system.startsWith('zh')) return 'zh-CN'
  return (['ja', 'de', 'ru', 'fr'] as const).find(code => system.startsWith(code)) ?? 'en'
}

// Only the delivered settings region is localized; other regions retain their current copy.
const copy = {
  'zh-CN': ['设置', '关闭', '界面语言', '界面主题', '夜间', '日间', '数据存储目录', '应用更新', '公告'],
  'zh-TW': ['設定', '關閉', '介面語言', '介面主題', '夜間', '日間', '資料儲存目錄', '應用程式更新', '公告'],
  en: ['Settings', 'Close', 'Interface language', 'Interface theme', 'Night', 'Day', 'Data storage directory', 'Application updates', 'Announcements'],
  ja: ['設定', '閉じる', '表示言語', '表示テーマ', '夜間', '昼間', 'データ保存先', 'アプリ更新', 'お知らせ'],
  de: ['Einstellungen', 'Schließen', 'Oberflächensprache', 'Oberflächendesign', 'Nacht', 'Tag', 'Datenspeicherverzeichnis', 'Anwendungsupdates', 'Ankündigungen'],
  ru: ['Настройки', 'Закрыть', 'Язык интерфейса', 'Тема интерфейса', 'Ночь', 'День', 'Каталог данных', 'Обновления приложения', 'Объявления'],
  fr: ['Paramètres', 'Fermer', 'Langue de l’interface', 'Thème de l’interface', 'Nuit', 'Jour', 'Dossier de données', 'Mises à jour', 'Annonces'],
} satisfies Record<Language, string[]>

class LanguagePreference {
  current = $state<Language>(readPreference())
  labels = $derived(copy[this.current])
  set(value: string) {
    if (!isLanguage(value)) return
    this.current = value
    try { localStorage.setItem('fitlab-language', value) }
    catch { /* Selection still works if optional persistence is blocked. */ }
  }
}

export const language = new LanguagePreference()
