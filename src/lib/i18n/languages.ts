/** Stable locale identities/autonyms, not translatable UI messages or game names. */
export const languages = {
  'zh-CN': '简体中文', 'zh-TW': '繁體中文', en: 'English', ja: '日本語',
  de: 'Deutsch', ru: 'Русский', fr: 'Français',
} as const
export type Language = keyof typeof languages
