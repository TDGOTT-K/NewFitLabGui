# Keyed UI messages (issue #46)

New UI, including #43, must use the reactive exports from
`lib/settings/language.svelte`: `t('settings.title')`,
`t('settings.languageSummary', { count, name })`, and `renderMessage(message)`.
Logic returns a typed `Message` (`{ key, params }`), not translated strings; render
it at the presentation boundary so switching locales updates existing errors.
The explicit-locale equivalents live in `keyed/messages.ts` for logic/tests.
`language.number(value, options)` and `language.date(value, options)` read reactive
locale state and use Intl only. Date callers choose a timezone when deterministic
output is needed. Unavailable engine results must remain unavailable, never zero.

The six source catalogs have identical semantic keys. `npm run generate:i18n`
builds `zh-TW.json` with the unchanged vendored OpenCC bundle and explicit
`zh-TW.overrides.json`, plus the parameter types in `schema.ts`. These generated
outputs are committed for clean-checkout type checking; build regenerates them
and `npm run check:i18n` fails stale output. Edit source messages, not generated
outputs. No locale network requests or new dependencies are used.

Messages support opaque interpolation and ICU-style cardinal/ordinal plurals,
exact numeric branches, offsets, nested plurals, `#`, and apostrophe quoting.
Unsupported ICU formats fail explicitly. Never concatenate translated fragments.
Numeric arguments use Intl formatting; inserted strings are not reparsed,
translated or interpreted as HTML. Use Svelte text bindings, not `{@html}`.
Every locale must provide its Intl plural categories plus `other`; branches must
be nonempty and have matching argument signatures. Metadata records machine
assistance and outstanding native-language review. Applicable legacy/OpenCC
license and third-party notices remain at the paths listed in metadata.

## Deliberate migration boundary

SettingsDialog is fully keyed, including appearance labels, locale selection,
disabled backend notices, accessible descriptions and buttons. Locale option
names remain stable native autonyms from `languages`, not translated game names.
Its new screen-reader description exercises a full plural/interpolated message
without changing the visible zh-CN reference. Storage, updates and announcements
remain disabled; locale/theme preferences retain their existing storage keys.

`legacy-boundary.json` names the pre-existing production files that have **not**
been migrated. The gate checks SettingsDialog and automatically includes new
TS/Svelte files outside that fixed list. It rejects CJK literals outside catalogs,
legacy lookup calls, raw Svelte text/user-facing attributes, and unknown literal
semantic keys; actual imported t() calls and typed Message descriptors must use
every catalog key. Comments, tests, catalogs and generated types do not count as
usage. Type checking additionally rejects missing/wrong/extra message parameters.
This is a scoped static check, not proof that arbitrary dynamic data is translated.
User/model/Host data remains opaque. Shrink the boundary when migrating; do not
add new UI to the exemptions. Add catalog keys alongside their production uses.

The old raw-text translator, dictionaries, aliases and development-only game
terms still exist and their strings remain visible in source. This child does
not complete #45's whole-src no-raw-text/CJK gate, full migration, Host-localized
names, or whole-application seven-locale overflow/screenshot coverage. Official
game terminology is not hand-translated here. Host metadata integration remains
behind the actual merged upstream #379. No frozen reference images are refreshed.

`keyed-settings.spec.ts` verifies every migrated label/notice, reactive switching,
theme changes, persistence, opaque fixture content, and overflow at 1440×900 in
all seven locales and both themes. It attaches review screenshots, not baselines.
CI publishes these screenshots as `keyed-settings-seven-locale-review`, including
the bottom scroll position when needed. Existing routing, security, Host and
frozen-reference checks are unchanged.
