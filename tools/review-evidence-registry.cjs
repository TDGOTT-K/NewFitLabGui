// Declarations for the screenshot review surfaces.  A declaration is either an
// exact path (used by small, focused registries) or a path pattern (used by the
// locale/theme matrices emitted by the visual specs).  The registry is kept in
// CommonJS so the CI packer and Vitest can consume the same source of truth.
const locales = '(?:zh-CN|zh-TW|en|ja|de|ru|fr)'
const themes = '(?:dark|light)'
// Every review screenshot emitted by the keyed specs carries its locale and
// theme in the file name.  Keeping the directory and filename rules together
// prevents unrelated PNGs (for example a test attachment copied into a suite
// directory) from silently entering the lossless archive.  New declared shots
// in an existing visual suite remain valid without changing a brittle count.
const DECLARED_EVIDENCE = Object.freeze({
  settings: Object.freeze([
    { pattern: new RegExp(`^keyed-settings-[A-Za-z0-9-]+/settings-[A-Za-z0-9-]*${locales}-${themes}(?:-[A-Za-z0-9-]+)*\\.png$`) },
    // Equipment-browser captures use the test's locale/theme in the Playwright
    // output directory; their basename is the declared interaction state.
    { pattern: /^keyed-settings-[A-Za-z0-9-]+\/settings-equipment-browser-(?:fixture|menu|capability-unavailable|path-filter|page-error|loading|abyss)\.png$/ },
  ]),
  share: Object.freeze([{ pattern: new RegExp(`^keyed-share-[A-Za-z0-9-]+/share-[A-Za-z0-9-]*${locales}-${themes}(?:-[A-Za-z0-9-]+)*\\.png$`) }]),
  host: Object.freeze([
    { pattern: new RegExp(`^(?:host-catalog-localization|personal-fitting-localization)/[A-Za-z0-9-]*${locales}-${themes}(?:-[A-Za-z0-9-]+)*\\.png$`) },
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
  return entries
}

module.exports = { DECLARED_EVIDENCE, validateDeclaredEntries }
