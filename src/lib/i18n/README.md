# Frozen localization resources

New and migrated UI uses the typed [keyed message API](keyed/README.md). The
resources below remain the explicit legacy boundary; they are not complete
seven-locale keyed catalogs and must not be used for new #43 UI.

The seven dictionaries and legacy aliases are copied from the read-only EVE FitLab
`locales/` directory. `game-terms.json` contains only its public `data/locale-game.json`
`terms` field (localized display names/labels), not attributes, rules, saves or accounts.
The original dictionary license is retained beside the resources. CCP game names retain
CCP ownership; this project is not endorsed by CCP.

`vendor/opencc.js` is the unchanged legacy `locale-vendor.js` conversion bundle. Its MIT
license and third-party Apache data notices are retained. No dependency version changes
or network locale requests are needed. The seven UI dictionaries ship with the production
renderer. Public game-name terms are development-only, like the display catalog; production
uses Host-provided names without substituting fixture identities.

`translator.ts` ports semantic keys, aliases, plural selection, exact phrase matching,
opaque parameters, quoted user-text protection, English/source fallbacks and Traditional
Chinese conversion. Svelte binds presentation explicitly; there is no DOM mutation observer
and model values, canonical category paths and user names/tags/notes are never translated.
GUI-specific unavailable messages have a separate English supplement; locales without a
translation deliberately use that fallback. Unknown phrases stay in the source language
instead of being assembled from unrelated dictionary fragments; composed messages use
explicit parameters. These translations do not enable backend actions.
