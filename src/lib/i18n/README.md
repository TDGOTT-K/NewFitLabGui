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

Issue #51 now bypasses `gameName`/raw-text lookup for Host catalog rows, branch labels,
item-info identity/attribute/unit metadata, library hull identities, the inspector hull,
and fitted modules/charges/inventory. Official maps are retained with canonical IDs and
paths; `catalog/localization.ts` selects en/zh/ja/de/ru/fr and applies pinned OpenCC only
for zh-TW. An absent selected entry falls back only to official English (or the declared
English type identity); unavailable metadata never acquires an internal attribute name
or inferred unit. Empty official unit strings remain empty. UI preference changes do
not mutate fit input, share snapshots, names, pilot/plan names, notes, tags or history.

`game-terms.json` is intentionally **not deleted**. Remaining consumers under #45 are
development-only `DisplayCatalogAdapter` search/names, the public example-library
market taxonomy/search in disconnected/development mode, and `DisplayCharacterSkillClient`
skill names/groups/search. `translateFor` still includes those terms for unmigrated
fixture labels. Their production Host replacement is not part of #51, nor is a broad
keyed rewrite of the surrounding legacy shell. #45 and #43 remain open. The curated
`catalog/official-test-fixture.json` is test-only public metadata read from the exact
reviewed Host; mandatory `test:host` checks it against live DTOs. It is not a runtime mock
or a frozen screenshot reference.

`translator.ts` ports semantic keys, aliases, plural selection, exact phrase matching,
opaque parameters, quoted user-text protection, English/source fallbacks and Traditional
Chinese conversion. Svelte binds presentation explicitly; there is no DOM mutation observer
and model values, canonical category paths and user names/tags/notes are never translated.
GUI-specific unavailable messages have a separate English supplement; locales without a
translation deliberately use that fallback. Unknown phrases stay in the source language
instead of being assembled from unrelated dictionary fragments; composed messages use
explicit parameters. These translations do not enable backend actions.
