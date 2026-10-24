# Keyed UI messages (issue #46)

## Library (#69, child of #45)

Library shell, counts, tag controls, accessibility, empty states and row fallbacks
use whole keyed messages. Existing shell.library, workbenchTitle.noSkills,
fit.unavailable, personal labels/errors and catalog.itemUnavailable are reused.
Pending or unavailable official metadata keeps its existing unavailable fallback;
language.item still selects official names with the unchanged English fallback.
Opaque fit/pilot names, tags and notes remain untouched. Notes wrap without a
line-clipping mask. Counts use ICU plurals/Intl with the selected locale.

Canonical ship-root and faction-logo constants are exported unchanged from model.
language.branch encapsulates the same existing legacy taxonomy presentation; no
market/faction, game-term or filtering/selection/order/persistence behavior changes.
Only Library.svelte leaves the legacy boundary. Locale changes neither mutate
canonical state nor replay model/search/load calls. #45 remains open, and
#63/#64/#66, characters/auth/skills and adapters/contracts remain deferred.

Machine-assisted UI translations await native review. Pinned generation is
unchanged. keyed-settings-library.spec.ts covers seven locales and both themes
at 1440x900, strict zero horizontal text/control overflow without clipping or
masks, retained filters/selections/maps and loading/unavailable/empty/fallback
presentation. Review screenshots use existing keyed-settings routing. Frozen
references/tolerances/implemented flags, CI, dependencies and exact fe828641
runtime provenance and mandatory real Host/Electron gates remain unchanged.

## Equipment browser (#67, child of #45)

EquipmentBrowser shell, counts, filters, accessibility, menus and notices use
whole keyed messages. Search, continuation and capability errors retain typed
descriptors rendered at the UI edge. The pure catalogFailure helper preserves
the existing safe Host-code policy; unknown exceptions use caller-specific owned
copy, never exception text/data. Adapter unavailability reasons remain canonical
data and are not translated or echoed. Locale switching does not replay queries.

The four Workbench wrapper accessibility labels are keyed; lifecycle, drag/drop,
fitting, persistence and evaluation stay unchanged. Only these two fully migrated
components leave the legacy boundary. language.branch copies the previous branch
expressions exactly: official map selection and metadata-unavailable fallback,
or existing legacy fixture-label lookup when no map is supplied. language.item,
language.path, catalog adapters/tree/types, canonical paths and all query/paging
algorithms remain unchanged. Fixture taxonomy, aliases, supplements and game-terms
are explicitly retained; this does not complete tracker #45.

Machine-assisted UI translations await native review. Pinned OpenCC generates
zh-TW/schema. Seven-locale/both-theme browser tests check strict zero horizontal
overflow and retained-state/call-count invariance. Review screenshots use existing
keyed-settings routing; no baselines, tolerances, implemented flags, dependencies,
runtime provenance, Host gates or CI configuration change.

## Fitting slots and footer (#62, child of #45)

FittingSlots, WorkbenchStatus and fitting-domain diagnostics are keyed. The store
retains typed mutation, rejection and cancellation notices; footer composition
uses whole templates and renderMessage at presentation, without replaying edits.
Host failures follow the existing safe-code policy; unknown exceptions and catalog
unavailability use generic owned copy, never arbitrary provider/process text.
Opaque Host issues and official language.item names remain unchanged.

The three completely migrated files leave the legacy boundary. store.svelte.ts
remains listed because its unchanged portable pilot defaults are canonical legacy
model data. Its GUI-only metadata/edit/commit notice seam now accepts typed messages
only (#130); raw-string notice compatibility and the store's direct legacy translator
dependency are retired. Recursive cancellation/rejection descriptors and all existing
visible copy remain unchanged. This is not new visible-copy coverage or retirement of
the dictionaries, aliases, supplements, game terms or their other fallback consumers.
No exemption is added, and persistence/serialization algorithms,
ordered edit queue, cancellation ownership, independent history and Host gates
remain unchanged. Machine-assisted translations await native review; unchanged
pinned OpenCC generates zh-TW. Seven-locale/both-theme surface and footer evidence
uses existing keyed-settings routing, without baseline or CI changes. #45 stays open.

Store tests reject raw strings at notice/nested-notice/edit/commit type boundaries
without invoking invalid edits, prevent the direct translator dependency from returning,
and verify exact retained/nested rendering in all seven locales with opaque values,
safe diagnostics and unchanged history, storage and request/evaluation counts.

## Workbench inspector (#60, child of #45)

FittingInspector shell labels, accessibility copy, source/loading notices and
complete retained dialogs are keyed. Its local evaluation model retains Message
diagnostics with the existing HostClientError safe-code policy, never exception
text or provider data; unknown failures use a generic message. Locale switches
render retained state without re-evaluating or changing fitting/history/storage.
Partial results, supplied zero, missing/unsupported values, physical Host issues,
input cloning and stale-response protection are unchanged.

Only FittingInspector and workbench/inspector leave the legacy boundary. The
language.item parameter now accepts name-only identity fields; its implementation
is identical. All six existing UI consumers (browser, inspector, slots, Item Info,
library and ship picker) remain compatible. Official maps retain selected-locale
then English fallback. Fixture hulls use the existing legacy game-name path;
game-terms.json remains explicitly retained, not replaced by invented taxonomy.
Existing keyed stat labels/units and other workbench/store/footer consumers are
outside this child. No runtime, transport, persistence or portable changes.

keyed-settings-workbench-inspector.spec.ts adds seven-locale/both-theme review
screenshots and zero horizontal text/control overflow checks, including retained
menus/dialogs, loading, error and partial-result states. Evidence uses the existing
keyed-settings artifact routing, never frozen baselines. Machine-assisted copy
awaits native review; unchanged pinned OpenCC generates zh-TW. Exact fe828641 and
the mandatory real Host/save/restart and frozen checks remain unchanged. #45 is
still the open whole-application acceptance tracker.

## Workbench title (#58, child of #45)

WorkbenchTitle uses whole keyed labels, accessibility copy and unavailable-feature
dialogs. Metadata edits retain typed messages; the draft save indicator is a
Message rendered at the UI edge. The only store API change is accepting either
legacy strings or Message metadata notices. Queue/cancellation/footer diagnostics,
personal save logic, serialization and other workbench consumers remain unchanged
and explicitly legacy. Only WorkbenchTitle leaves the legacy boundary.

The title locale tests cover seven locales/both themes, strict zero horizontal
text/control overflow, retained state and opaque user content. Review screenshots
use the existing keyed-settings artifact glob, never frozen baselines. New copy
is machine-assisted and awaits native review; pinned OpenCC generates zh-TW.
Official Host names and exact fe828641 runtime/provenance stay unchanged. This is
not completion of the workbench, library, characters or tracker #45.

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

SettingsDialog and ShareDialog are fully keyed. Settings includes appearance
labels, locale selection,
disabled backend notices, accessible descriptions and buttons. Locale option
names remain stable native autonyms from `languages`, not translated game names.
The settings screen-reader description exercises a full plural/interpolated message
without changing the visible zh-CN reference. Storage, updates and announcements
remain disabled; locale/theme preferences retain their existing storage keys.

`legacy-boundary.json` names the pre-existing production files that have **not**
been migrated. The gate checks migrated share/settings/shell/About files and includes new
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
game terminology is not hand-translated here. Host metadata still requires GUI
integration with the merged upstream #379 contract and a reviewed runtime artifact.
No frozen reference images are refreshed.

`keyed-settings.spec.ts` verifies every migrated label/notice, reactive switching,
theme changes, persistence, opaque fixture content, and overflow at 1440×900 in
all seven locales and both themes. It attaches review screenshots, not baselines.
CI publishes these screenshots as `keyed-settings-seven-locale-review`, including
the bottom scroll position when needed. Existing routing, security, Host and
frozen-reference checks are unchanged.

## Share migration (#49, child of #45)

Share framing/binary/payload/codec and ShareDialog no longer use raw-text lookup.
Admission failures carry `ShareError.diagnostic` (`Message` key/params); the Error
message is only the semantic key, never payload text or runtime exception copy.
Compatibility limits and parse/import statuses retain descriptors and render at
the UI edge. The unmigrated workbench status and inspector accept share messages
without changing their remaining legacy UI. Complete parse-status templates avoid
concatenating translated fragments. Preview counts use ICU plurals/Intl, and
names, notes, tags, pilots and wire-format prefixes remain opaque data.

`keyed-share.spec.ts` covers seven locales and both themes at 1440x900, including
valid/invalid previews, absent cargo, EVF4/extended-input guards, import, supported
EVF2 export, refused lossy export and reactive retained diagnostics. It attaches
review screenshots and fails labelled-control overflow/clipping. Existing share
compatibility/security/fixture tests remain enabled. Share sources have been
removed from the legacy exemption list; remaining app migration and Host names
still belong to #45. No runtime artifact rotation or baseline updates are included.

The single `share.legacyPlanName` key is **not UI copy**: it preserves the exact
canonical legacy EVF3 plan-name fallback. `payload.ts` reads it explicitly with
`t('zh-CN', ...)`, never the selected locale; neither fallback truthiness nor the
portable shape changes. Regression tests protect the source value and projected
snapshots for implantPlan-only, absent/empty plan names and explicit user names in
all seven UI preferences. Translations/zh-TW generation never rewrite that model
value. Do not reuse this compatibility exception for visible errors or statuses.

## Shell and developer introduction (#54, child of #45)

App route titles, AppHeader, WindowControls and the
complete AboutDialog are keyed and removed from the legacy boundary. Browser
window-control labels are whole messages, not translated fragments. About copy,
clipboard fallback and link/game errors retain typed Message descriptors and
react immediately to preference changes. Modal navigation, focus restoration,
scroll reset and fixed-destination external IPC behavior remain unchanged.

`ui/public-identity.json` is exact public attribution/contact data, not a locale
catalog: developer name, application, game ID, domain, email, QQ, tools, network
and donation address remain opaque. Templates interpolate identities without
reparsing them. The existing QR image and all frozen references are untouched.
Valid legacy translations are reused with their retained license; additions and
terminology corrections are machine-assisted and await native-language review.

`keyed-shell-about.spec.ts` reviews all seven locales in both themes at 1440x900,
captures the header and every needed About scroll position, and applies strict
zero horizontal text/control overflow (no +1 allowance, clipping or masks).
It covers retained statuses, opacity, route titles/navigation, unsaved fitting
and character drafts, focus/scroll reset, clipboard fallback, and safe links.
Review evidence is separate from frozen baselines. Complete personal-fitting
startup/save/reopen and exact fe828641 real Host/Electron checks remain enabled;
no CI routing/runtime/provenance or library/workbench migration is part of #54.
The parent #45 remains open.

## Characters (#79, child of #45)

Characters and Portrait use keyed owned shell, dialog, accessibility and status
messages. The GUI-only CharacterAvailability and ProfileSelection seams retain
Message descriptors until rendering; they do not change shared Availability or
declare a Host contract. Canonical builtin names/order/profiles, default folder
and copy suffix are exported unchanged from model. Copy/paste payloads, slicing,
opaque names/folders and storage/validation algorithms remain independent of
locale. No old state is read. The model remains a documented legacy boundary for
these canonical identities, not a new exemption for UI copy.

Skill identities, groups, Roman levels and SP are existing data. language.item
and language.branch preserve the identical fixture fallback; no official skill
translations, prerequisite formulas or missing point totals are invented. The
display fixture stays development-only. Diagnostic sentences in bundled locale
catalogs are not the fixture itself: production tests retain the skill-data
sentinel and assert no skill rows, groups, source note or external requests.
The merged #36 provider/account diagnostic path is unchanged; login and skill
import remain unavailable pending #39.

The Characters seven-locale/both-theme visual matrix covers shell states,
menus, distinct dialogs, clipboard/storage/adapter failures, supplied and
unavailable totals, disconnected plans and production/import gating. Captures
include every needed scroll position and strict zero horizontal text/control
overflow without masking or ellipsis. Locale changes retain drafts, modal
values, selection, filters, canonical storage and request counts. The additive
evidence declarations require every scenario and required scroll, reject
unknown states and reuse the unchanged capped split-archive/full-union verifier.
References, implemented flags, tolerances, dependencies and all real Host gates
are unchanged. Translation additions are machine-assisted, awaiting native
review; pinned zh-TW generation and existing license notices are retained.

## Sandbox shell compatibility (#14 / PR #38)

The former sandbox placeholder is now the fixed fixture shell. Its headings,
accessible labels, panel/editor copy and retained notices use the typed keyed
API without adding legacy exemptions. `shell.sandboxKicker` is the existing
shell's explicit `FIXTURE / DEMO` badge in all locales. The zh-CN shell wording
and computed geometry stay unchanged. Added translations are machine-assisted
and await native review; zh-TW uses the same pinned OpenCC generation.

`sandbox/presentation.ts` maps scene/team/rack identities to typed messages;
unknown identities retain opaque source values. Fixture names, type labels,
script source and canonical observation JSON are never translated or rewritten.
Initial/apply/reset notices retain descriptors and react without re-execution.
`keyed-settings-sandbox.spec.ts` checks seven locales in both themes, visible
text/control overflow with zero slack, opaque drafts and retained notices.
Review screenshots reuse the existing keyed-settings artifact upload, with no
CI edits. This is shell-only acceptance: no live combat, full #45 migration or
frozen sandbox baseline coverage is claimed. Both sandbox regions stay pending.
