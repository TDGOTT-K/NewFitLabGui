// Declarations are the source of truth for review evidence. Patterned suites
// carry an explicit required matrix so a skipped interaction/locale/theme
// cannot be hidden by a single regex-matching screenshot.
const locales = ['zh-CN', 'zh-TW', 'en', 'ja', 'de', 'ru', 'fr']
const themes = ['dark', 'light']
const localePattern = '(?:zh-CN|zh-TW|en|ja|de|ru|fr)'
const themePattern = '(?:dark|light)'
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const matrix = (make, states) => locales.flatMap(locale =>
  themes.flatMap(theme =>
    states.map(state => new RegExp(make(escape(locale), escape(theme), escape(state))))
  )
)
const settingsBaseStates = ['base', 'bottom']
const fittingStates = ['fixture', 'loading', 'unavailable', 'safe-error', 'unknown-error', 'inventory', 'module-menu', 'rack-menu', 'rejected', 'pending', 'mixed-cancelled']
const inspectorStates = ['fixture', 'scenarioDialog', 'equipmentDialog', 'calculationDialog', 'menu', 'loading', 'safe-error', 'unknown-error', 'received', 'partial', 'official', 'image-fallback']
const titleStates = ['initial', 'pilotUnavailable', 'implantsUnavailable', 'scenarioUnavailable', 'notes', 'edited', 'storage-failure', 'imported']
const equipmentStates = ['fixture', 'menu', 'capability-unavailable', 'path-filter', 'page-error', 'loading', 'abyss']
const shareStates = ['invalid', 'extended', 'fingerprint', 'preview', 'export', 'refused']
const hostCatalogBasicStates = ['loading', 'metadata', 'tabEffects', 'tabRequirements', 'tabTraits']
const hostCatalogStateStates = ['quote-0', 'quote-1', 'quote-2', 'quote-3', 'quote-4', 'quote-5', 'quote-6', 'quote-7', 'unavailable', 'mismatch', 'error']
const itemRequirementsStates = ['delayed', 'empty', 'missing', 'unavailable', 'error', 'name-error']
const personalStates = ['picker', 'stats', 'delete', 'import']
const libraryStates = ['fixture', 'tags', 'empty', 'fallbacks', 'untagged', 'filtered', 'loading', 'unknown-hull-notes']
const characterStates = ['none', 'all-five', 'expanded', 'search', 'skill-info', 'avatar', 'empty', 'filter', 'roster-search', 'plans', 'import',
  'root-menu', 'new-dialog', 'builtin-menu', 'copy-dialog', 'custom-edit', 'preset', 'clear', 'saved', 'custom-menu', 'rename-dialog', 'renamed',
  'folder-new-dialog', 'folder-rename-dialog', 'folder-delete-dialog', 'discard-dialog', 'copied', 'paste-ready', 'delete-dialog', 'deleted',
  'clipboard-empty', 'clipboard-invalid', 'selection-unavailable', 'selection-invalid', 'selection-failed', 'preset-unavailable', 'preset-invalid',
  'preset-failed', 'unsaved', 'storage-failed', 'provided-points', 'catalog-unavailable', 'catalog-failed', 'production-unavailable', 'production-import']
// Complete observed 1440x900 scroll coverage, identical in every locale/theme.
// Declare each required path, not a fixed total or a single regex match.
const characterPositions = {
  'all-five': [0, 1], expanded: [0, 1, 2, 3], filter: [0, 1, 2, 3],
  'custom-edit': [0, 1, 2], preset: [0, 1, 2], clear: [0, 1, 2],
  copied: [0, 1, 2], 'paste-ready': [0, 1, 2], 'provided-points': [0, 1],
}
const characterShots = characterStates.flatMap(state => (characterPositions[state] ?? [0]).map(position => state + '-' + position))
// Account states with characters require both scroll positions; additional
// positions remain accepted so longer translations are never omitted.
const accountStates = ['empty', 'multiple', 'no-encryption', 'relogin', 'port-busy', 'market-enabled']
const accountShots = accountStates.flatMap(state =>
  ['empty', 'market-enabled'].includes(state) ? [`${state}-0`] : [`${state}-0`, `${state}-1`])
const settingsDeclarations = [
  { pattern: new RegExp(`^keyed-settings-characters-[A-Za-z0-9-]+/settings-characters-${localePattern}-${themePattern}-(?:${characterStates.join('|')})-\\d+\\.png$`), required: matrix((locale, theme, shot) => `^keyed-settings-characters-[A-Za-z0-9-]+/settings-characters-${locale}-${theme}-${shot}\\.png$`, characterShots) },
  { pattern: new RegExp(`^keyed-settings-draft-trans-[A-Za-z0-9-]+/settings-draft-guard-${localePattern}-${themePattern}(?:-save-failed|-save-unavailable)?\\.png$`), required: matrix((locale, theme, state) => `^keyed-settings-draft-trans-[A-Za-z0-9-]+/settings-draft-guard-${locale}-${theme}${state === 'dialog' ? '' : '-' + state}\\.png$`, ['dialog', 'save-failed', 'save-unavailable']) },
  { pattern: new RegExp(`^keyed-settings-accounts-[A-Za-z0-9-]+/settings-accounts-${localePattern}-${themePattern}-(?:${accountStates.join('|')})-\\d+\\.png$`), required: matrix((locale, theme, shot) => `^keyed-settings-accounts-[A-Za-z0-9-]+/settings-accounts-${locale}-${theme}-${shot}\\.png$`, accountShots) },
  { pattern: new RegExp(`^keyed-settings-[A-Za-z0-9-]+/settings-${localePattern}-${themePattern}(?:-bottom)?\\.png$`), required: matrix((locale, theme, state) => `^keyed-settings-[A-Za-z0-9-]+/settings-${locale}-${theme}${state === 'bottom' ? '-bottom' : ''}\\.png$`, settingsBaseStates) },
  { pattern: new RegExp(`^keyed-settings-[A-Za-z0-9-]+/settings-sandbox-${localePattern}-${themePattern}\\.png$`), required: matrix((locale, theme) => `^keyed-settings-[A-Za-z0-9-]+/settings-sandbox-${locale}-${theme}\\.png$`, ['sandbox']) },
  { pattern: new RegExp(`^keyed-settings-[A-Za-z0-9-]+/settings-fitting-${localePattern}-${themePattern}-(?:${fittingStates.join('|')})-\\d+\\.png$`), required: matrix((locale, theme, state) => `^keyed-settings-[A-Za-z0-9-]+/settings-fitting-${locale}-${theme}-${state}-\\d+\\.png$`, fittingStates) },
  { pattern: new RegExp(`^keyed-settings-[A-Za-z0-9-]+/settings-workbench-inspector-${localePattern}-${themePattern}-(?:${inspectorStates.join('|')})-\\d+\\.png$`), required: matrix((locale, theme, state) => `^keyed-settings-[A-Za-z0-9-]+/settings-workbench-inspector-${locale}-${theme}-${state}-\\d+\\.png$`, inspectorStates) },
  { pattern: new RegExp(`^keyed-settings-[A-Za-z0-9-]+/settings-workbench-title-${localePattern}-${themePattern}-(?:${titleStates.join('|')})(?:-bottom)?\\.png$`), required: matrix((locale, theme, state) => `^keyed-settings-[A-Za-z0-9-]+/settings-workbench-title-${locale}-${theme}-${state}(?:-bottom)?\\.png$`, titleStates) },
  { pattern: new RegExp(`^keyed-settings-[A-Za-z0-9-]+/settings-equipment-browser-(?:${equipmentStates.join('|')})\\.png$`), required: equipmentStates.map(state => new RegExp(`^keyed-settings-[A-Za-z0-9-]+/settings-equipment-browser-${escape(state)}\\.png$`)) },
  { pattern: new RegExp(`^keyed-settings-library-[A-Za-z0-9-]+canonical-state-${localePattern}-${themePattern}-new/settings-library-(?:${libraryStates.join('|')})\\.png$`), required: matrix((locale, theme, state) => `^keyed-settings-library-[A-Za-z0-9-]+canonical-state-${locale}-${theme}-new/settings-library-${state}\\.png$`, libraryStates) },
]
const DECLARED_EVIDENCE = Object.freeze({
  settings: Object.freeze(settingsDeclarations),
  share: Object.freeze([{ pattern: new RegExp(`^keyed-share-[A-Za-z0-9-]+/share-(?:${shareStates.join('|')})-${localePattern}-${themePattern}(?:-bottom)?\\.png$`), required: matrix((locale, theme, state) => `^keyed-share-[A-Za-z0-9-]+/share-${state}-${locale}-${theme}(?:-bottom)?\\.png$`, shareStates) }]),
  host: Object.freeze([
    { pattern: new RegExp(`^host-catalog-localization/${localePattern}-${themePattern}-browser\\.png$`), required: matrix((locale, theme) => `^host-catalog-localization/${locale}-${theme}-browser\\.png$`, ['browser']) },
    { pattern: new RegExp(`^host-catalog-localization/${localePattern}-${themePattern}-item-info\\.png$`), required: matrix((locale, theme) => `^host-catalog-localization/${locale}-${theme}-item-info\\.png$`, ['item-info']) },
    { pattern: new RegExp(`^host-catalog-localization/item-info-${localePattern}-${themePattern}-(?:${hostCatalogBasicStates.join('|')})\\.png$`), required: matrix((locale, theme, state) => `^host-catalog-localization/item-info-${locale}-${theme}-${state}\\.png$`, hostCatalogBasicStates) },
    { pattern: new RegExp(`^host-catalog-localization/item-info-states-${localePattern}-${themePattern}-(?:${hostCatalogStateStates.join('|')})\\.png$`), required: matrix((locale, theme, state) => `^host-catalog-localization/item-info-states-${locale}-${theme}-${state}\\.png$`, hostCatalogStateStates) },
    { pattern: new RegExp(`^personal-fitting-localization/${localePattern}-${themePattern}-(?:${personalStates.join('|')})\\.png$`), required: matrix((locale, theme, state) => `^personal-fitting-localization/${locale}-${theme}-${state}\\.png$`, personalStates) },
    { pattern: new RegExp(`^host-catalog-localization/item-requirements-${localePattern}-${themePattern}-(?:${itemRequirementsStates.join('|')})\\.png$`), required: matrix((locale, theme, state) => `^host-catalog-localization/item-requirements-${locale}-${theme}-${state}\\.png$`, itemRequirementsStates) },
    // Synthetic UI states and actual pinned-Host readback remain distinct.
    { pattern: new RegExp(`^host-catalog-localization/loadout-${localePattern}-${themePattern}-(?:saved|failure)\\.png$`), required: matrix((locale, theme, state) => `^host-catalog-localization/loadout-${locale}-${theme}-${state}\\.png$`, ['saved', 'failure']) },
    { paths: ['plan', 'applied', 'reopened'].map(state => `host-catalog-localization/loadout-real-${state}.png`) },
    { paths: ['untrained', 'partial'].map(state => `host-catalog-localization/plan-analysis-${state}.png`) },
    { paths: ['host-catalog-localization/plan-booster-receipt.png'] },
  ]),
})

function declarationEntries(registry, group) {
  const declarations = registry?.[group]
  if (!Array.isArray(declarations) || declarations.length === 0) throw new Error(`No ${group} visual evidence declarations`)
  return declarations
}

function declarationMatches(declaration, value) {
  if (typeof declaration === 'string') return declaration === value
  if (!declaration || typeof declaration !== 'object') return false
  if (Array.isArray(declaration.paths) && declaration.paths.includes(value)) return true
  return declaration.pattern instanceof RegExp && declaration.pattern.test(value)
}

function validateDeclaredEntries(entries, group, registry = DECLARED_EVIDENCE) {
  const declarations = declarationEntries(registry, group)
  const exact = new Set()
  for (const declaration of declarations) {
    if (typeof declaration === 'string') exact.add(declaration)
    else if (declaration && Array.isArray(declaration.paths)) for (const value of declaration.paths) exact.add(value)
  }
  const actual = new Set(entries.map(entry => entry.path))
  for (const entry of entries) {
    if (!declarations.some(declaration => declarationMatches(declaration, entry.path))) {
      throw new Error(`Undeclared ${group} screenshot: ${entry.path}`)
    }
  }
  for (const path of exact) if (!actual.has(path)) throw new Error(`Missing declared ${group} screenshot: ${path}`)
  for (const declaration of declarations) {
    if (!declaration || typeof declaration !== 'object' || !Array.isArray(declaration.required)) continue
    for (const requirement of declaration.required) {
      const matches = typeof requirement === 'string' ? actual.has(requirement)
        : requirement instanceof RegExp && [...actual].some(value => requirement.test(value))
      if (!matches) throw new Error(`Missing declared ${group} screenshot: ${requirement}`)
    }
  }
  return entries
}

module.exports = { DECLARED_EVIDENCE, validateDeclaredEntries }
