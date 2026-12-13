# NewFitLabGui

EVE FitLab desktop UI for the NewFitlab engine. Svelte 5, TypeScript, Vite and Electron.
The header, fitting library (tree, rows and light theme), workbench title/editing actions
and status footer are implemented. The equipment browser has search/tree/filtering and
edit-intent interactions with frozen dark visual parity; light validation is supplemental.
The inspector renders actual Host resource meters, HP/resists, capacitor, movement,
locking, drone capacities and DPS. Missing/unsupported values stay unavailable. Frozen
dark parity and supplemental light checks still cover the unchanged disconnected state;
the real desktop acceptance checks supplied numbers against the same CLI input.
The fitting-slots region is implemented with frozen dark parity and supplemental dark/light
layout checks, including the scrolled drone/cargo area.
The settings dialog is implemented with frozen dark parity. Its language selector switches
the delivered UI at runtime across zh-CN, zh-TW, en, ja, de, ru and fr, persists the selection,
and uses the frozen legacy dictionaries, aliases and English/source fallback behavior.
User-authored names, tags, folders and notes remain unchanged. Language markers, shell fonts,
catalog labels and accessibility copy follow the selection; visual references stay zh-CN.
Public game-name translations stay development-only; production uses Host-provided names.
Theme selection shares the header preference and survives reloads. The announcement viewer
uses the fixed public feed via a no-argument desktop bridge. Only eligible, unread startup
notices can open over the Library before navigation or another dialog intervenes. Read receipts
are optional GUI preferences for displayed notices only; browser-only mode does not fetch.
An update notice does not start a download or update installation, and no legacy state is read.
With the isolated reference server and GUI dev server running, `node tools/check-settings-parity.mjs`
supplements the frozen dark check with full-dialog dark/light comparisons at the unchanged
2% limit. Images stay in memory, state reads are fixture-only and backend writes are blocked.
The character skills region is implemented with frozen dark parity, supplemental dark/light
fixture checks, roster/search, grouped level selection and independent custom-character storage.
The item information window preserves frozen dark parity and supplemental dark/light
checks of its disconnected state. Ship, equipment-browser and fitted-module/ammo
context menus open it; close/Escape return focus, and titlebar dragging stays inside the viewport.
Metadata uses the catalog adapter (`catalog.type` in Electron). The fixed development Rifter
has a public display-only identity/description, labelled as a non-live example; production
does not substitute it for Host data. Prices default to disconnected/unavailable, never "loading"
indefinitely; consenting Electron users can display source-bound ESI unit quotes.
The existing base-attribute table displays supplied Host attribute names, units and values.
The Required skills tab lazily reads `CatalogClient.requirements` (the Host's `requiredSkills`)
for ships and equipment. Exact skill IDs/levels and official localized names are retained;
explicitly empty, unavailable capability, read errors and missing skill names stay distinct.
Switching locale or revisiting a tab does not repeat the read, and late replies cannot replace
a closed/reopened item. Only direct requirements are shown, not a computed prerequisite tree
or assessment of the current pilot. Traits and effects remain unavailable; no EVE formulas
are implemented in the renderer. `requirements.integration.ts` checks the built UI against
the unchanged fixed Host using headless Chromium; native Electron/IPC/focus/pack gates remain
separate and mandatory.
With the isolated reference and GUI dev servers running, `node tools/check-item-info-parity.mjs`
checks the complete dark/light unavailable window at 1440x900 in initial, close-hover and
dragged states at the unchanged 2% limit. Images stay in memory; state reads are fixture-only
and calculations/writes are blocked. A frozen light reference still requires operator input.
The developer introduction dialog is implemented with frozen dark parity and supplemental
dark/light full-content checks. It preserves public attribution, contact links and donation
content, with close/Escape/focus return and address copying. Its version is this GUI's package
version, not the legacy application's version. External links use only fixed Electron shell
destinations; browser-only mode explains their unavailability without navigating. The game
entry remains explicitly unavailable and does not change drafts.
With the isolated reference and GUI dev servers running, `node tools/check-about-parity.mjs`
checks the initial and scrolled donation content in both themes at the unchanged 2% limit.
Images stay in memory, state reads are fixture-only and calculations/writes are blocked.
The battle sandbox shell is delivered as an explicitly labelled fixed GUI demo at
`#sandbox`, not live combat or an engine replay. It uses only `reference/fixture.json`
Rifter identities, a fixed T+12s display clock and screen-layout positions. Measurements,
locks, Memory, commands and execution results stay unavailable; no game formulas, engine
sessions or legacy script contracts are used. Overview selection/filter/sort, panel folding,
log/transport toggles, view/grid switches and independent team script drafts are available.
Drafts are in memory only and never executed or automatically saved. Run, single-step,
speed and apply controls are disabled; reset changes presentation only. Public Rifter art
is already bundled, and the unchanged CCP frigate bracket is inlined with provenance/hash.
No external scene assets load at runtime. The cockpit/module space, right overview, separate log and
top transport leave separate surfaces for the future Host-backed work in #28–#29.
The tactical surface keeps the old view's dark styling under either application theme.
With the isolated reference and GUI servers running, `node tools/check-sandbox-styles.mjs`
compares old computed overview/editor/cockpit/module chrome styles and relative panel geometry in both application themes,
without running the old battle bundle, contacting a backend or capturing any images.
The operator accepted this shell-only scope for #14; full-scene frozen parity is deferred
to real combat work under #27/#28. No immutable sandbox baseline exists, so both sandbox
pixel regions remain pending. Full-scene 2% pixel acceptance and real combat are not claimed
complete. Existing references, tolerances and implemented checks are unchanged.
The two sandbox regions also defer old-project reference capture **before navigation**:
the old standalone `/after-hours/sandbox.html` (`body`) auto-loads live `sandbox.js`,
and no operator-provided deterministic paused fixture/baselines exist. Its recorded
URL/selector are metadata, not enabled capture support. Full deterministic paused reference
setup remains deferred under #27/#28 subject to operator reference authority; it is not
enabled automatically. All pre-existing region capture behavior is unchanged.
Sandbox UI copy, accessible labels and retained notices use the typed keyed API in seven
locales (machine-assisted translations, native review pending; zh-TW via pinned OpenCC).
Scene/team/rack copy uses explicit identity-based presentation maps. Fixture names, type
labels, source scripts and canonical observations stay opaque and unchanged. Locale/theme
tests check strict zero horizontal text/control overflow and retained-status reactivity;
review screenshots use the keyed-settings evidence group (uploaded when selected,
otherwise reviewed locally at the exact head), never baselines.
Other regions
are explicit pending entries in the visual manifest and are delivered through GitHub issues.
Electron connects to the versioned NewFitlab `fit-eval-v1` stdio Host. Browser-only
development retains an explicitly labelled unavailable mock; it is not a live calculation.

Character management keeps all-five and no-skills profiles separate and read-only. New GUI
characters can be created, copied, renamed, edited, deleted and organized in folders. Saved
profiles (including explicit zero-level overrides) and folders use only
`newfitlab.gui.characters.v1`; legacy character keys, saves, accounts and tokens are never read
or written. Corrupt or inaccessible storage blocks mutations with a visible error,
preserving its original content; a failed save retains the draft.
Unsaved edits require confirmation before switching characters/tabs or using navigation links;
reload/closing also prompts. Clipboard copy/paste is scoped to the roster and uses a validated
GUI-only payload, without accounts, tokens or personal portraits.

`CharacterSkillClient` separates catalog discovery, local comparison-level input and
unavailable prerequisite/SP capabilities. Desktop production uses the unchanged fixed Host
catalog's canonical Skill category/group/type identities and whole official names. Custom
profiles accept explicit levels 0–5 and default-level presets, preserving zero overrides;
these are manual comparison inputs, not account training or prerequisite-adjusted results.
They can be saved, selected for real fitting calculation, undone and reopened as snapshots.
No prerequisites are inserted/downgraded and no skill points are derived; the persistent
local-comparison notice and unavailable SP remain visible. This does not require #39 sync.
Development uses 505 public display-only identities/names/groups from the frozen public
catalog, labelled as a development example whenever displayed. This snapshot has no skill
ranks, prerequisites, SP tables or game formulas. Mock level changes are GUI selections only;
requirements, skill points and official skill descriptions remain unavailable. Production
excludes the mock snapshot; missing/failed real catalogs remain unavailable without a
development fallback. Saving custom GUI inputs does not claim game-rule/account validation.
EVE SSO has been audited and remains disconnected pending GUI-owned OAuth registration
and consent in [#36](https://github.com/TDGOTT-K/NewFitLabGui/issues/36). The import action
explains the missing inputs without opening a login or reading/migrating old accounts.
Electron owns a consent-gated public ESI average-price provider with source/timestamp/hash
and fresh/cached/stale/missing/unavailable states; browser-only mode remains disconnected.
Item information can display source-bound unit quotes after desktop consent; failures never
invent zero prices. Fit/library totals remain unavailable. Electron uses a separate
`%APPDATA%/newfitlab-gui` directory, preserving existing GUI drafts/preferences without
automatic old-account migration. No OAuth tokens
are exchanged or stored in this delivery. See [the audit and provider boundaries](docs/providers.md).
The fitting plan button and connected Characters plan tab share a basic implant/booster
workspace: catalog search, declared-slot replacement/removal, named GUI plans, confirmed
selection/deletion, and application of a cloned snapshot. Slot identity comes only from
Host category 20 and internal `implantness`/`boosterness` metadata, not item names or UI rules.
Plans use the independent `newfitlab.gui.loadouts.v1` key; corrupt/unreadable libraries block
writes and revision conflicts preserve the draft. Installed IDs remain in the existing full
desktop fitting request, with ordered application, undo/redo and save/reopen. Applying checks
the complete candidate through EngineClient before replacing the fitting; a failed calculation
leaves both the original fitting and plan draft intact. Imported portable fits remain immutable.
The pinned `fit-eval-v1` request has only ID arrays: explicit booster side-effect selection,
random doses/receipts, and plan-specific benefit/probability analysis remain disconnected.
No such fields are silently projected, and no bonuses or probabilities are calculated in UI.
This basic workspace does not claim the complete old plan-library feature inventory.

For supplemental complete character comparisons, start the isolated reference and GUI servers
described below, then run `node tools/check-characters-parity.mjs` on Windows. It checks
no-skills, all-five, expanded skill groups, skill search and roster search in both themes at
1440x900 using the pinned comparator and unchanged 2% limit. Built-ins derive only from the
public display catalog, other state reads use `reference/fixture.json`, and all calculation,
SSO and write requests are blocked. Images stay in memory; no baselines are generated.

The library lists desktop personal fits beside read-only `reference/fixture.json` examples.
New fits pick a hull through the real Host catalog; duplicate, rename, tags, notes and
confirmed deletion are supported. Electron main atomically writes versioned complete
`fit-eval-v1` requests to its independent userData `personal-fits.v1.json`, preserving
ordered cargo, skill overrides, implants and boosters. Save waits for pending equipment
edits. A corrupt/unknown-version library surfaces an error and cannot be overwritten.
No legacy or real user saves are read by tests. Browser development retains only metadata
drafts for frozen fixture parity; it does not substitute localStorage for desktop saves.

The fitting pilot button explicitly selects no-skills, all-V, or a saved profile from
the independent GUI character library. Selection copies the exact manual skill levels
(including zero overrides) into `fit.evaluate`; only the Host calculates results.
Skills and local pilot identity are one undoable draft edit, ordered after pending
equipment edits. Desktop save/reopen retains that snapshot and optional local identity,
not a live link to later roster changes. Existing records without an identity remain
readable. Cancel, evaluation errors and failed saves do not replace the draft; imported
immutable fits cannot be edited. Corrupt/unavailable roster data is reported without
writing it. These local snapshots are labelled as not synchronized online and do not
depend on online skill synchronization. The new pilot Host acceptance uses an isolated,
test-only hidden-window entry point; it does not replace the visible lifecycle/focus gates.

The examples use a local
display-only snapshot of public ship names and categories in `src/lib/library/catalog.json`.
It supports category expansion/filtering, tag filtering, search and keyboard selection.
Expansion preferences use a separate `fitlab.examples.*` key. Selecting an example opens
the workbench without changing its read-only source. In browser development, name, tags and notes
support editing, undo/redo and local draft saving under `newfitlab.gui.fixture-drafts.v1`.
Drafts survive reloads but never replace the frozen library example or write legacy saves.
Pilot/loadout selection and scenario controls explain that they are not connected.
Share-code import supports EVF4, EVFL1, EVF2 and EVF3 via a paste-and-preview dialog.
Imports can be separate in-memory drafts or desktop personal fits. Imported equipment
snapshots remain read-only and metadata is editable; saved imports preserve every portable
field alongside the Host request, including inputs the Host cannot express.
Unverified EVF4 rules and inputs the current Host cannot express explicitly block evaluation.
Export is explicitly EVF2-only and refuses unsupported fields instead of dropping them.
Image scanning, QR/image export and EVF4 export remain pending. See
[the share-code audit and supported boundaries](docs/share-code.md).
Valuations remain unavailable because the Host does not supply prices. The
reference Rifter icon is bundled from the public EVE image service for deterministic rows.
The inspector also bundles its public Rifter render; it never fetches ship art or private
data at runtime. Missing resource/stat values and prices remain unavailable, without zero
fallbacks or private transport details. Inspector evaluation uses only `EngineClient`;
Electron uses `HostEngineClient`, preserves results and versions, and surfaces safe failure
codes and path-bound warnings/errors on affected slots, without hiding partial results.
Browser-only production is disconnected. Desktop ship actions open Host item information;
scenario controls remain explicitly unavailable.

### GUI ownership

`WorkbenchStore` owns the editable draft, history and ordered equipment queue.
Library/open/new/import/delete and native close requests enter its draft-transition
guard; views cannot replace a dirty draft by navigating away. Save waits for queued
equipment edits, Discard retires their targets, and Cancel preserves them. A route
change only hides the view. Cargo targets remain ordered row positions, not type IDs.

The workbench's `WorkbenchComputation` owns evaluation scheduling, input versions,
pending/unavailable/received state and the single published result. App starts its
reactive observer for the renderer lifetime, not the Inspector lifetime. Input,
client or import-limit changes invalidate older responses; Inspector and slots read
that same result. Metadata/locale/theme rendering does not own computation.
`EngineClient` alone crosses the computation boundary; the renderer has no formulas,
and missing results remain unavailable. Unsupported portable inputs stay blocked.

Electron main owns the per-profile single-instance lock and accepted fits/accounts
write queues. Renderer draft consent and the independent Characters unload veto
precede shutdown; only after windows actually close does main drain accepted writes,
then dispose services. This is not a guarantee that rejected writes succeeded or
that Chromium localStorage was fsynced. Tests bound cleanup of their own captured
Electron main identity without bypassing the real unsaved-data guard.

Persistence owners distinguish missing from unreadable data: desktop personal fits
re-read and validate before mutations; accounts validate their GUI-only files at
initialization and latch a storage failure rather than enable account operations.
Characters validates its GUI-only localStorage library and re-reads before every
write, retaining a visible problem latch for that page lifetime. These failures
are not treated as an empty library or silently reset through the UI.
Failed saves retain drafts and report failure; no UI migrates legacy/private saves
or tokens. Browser fixture metadata remains a separate, limited development draft,
not a substitute for a complete personal-fit save.

The equipment browser supports name (Chinese/English), category and ID search, category
expansion/filtering, item selection, keyboard navigation, context menus and edit-request
gestures. In development only, it uses a public display-only catalog snapshot, never legacy
attributes or rules.
The snapshot allowlists identities, names and navigation paths from the frozen public
catalog; market icons come from its public assets. No engine results or private data are copied.
Its 5,085 display entries exclude unconnected fighters and subsystems; the count describes
the fixture, not a live engine catalog. Public market category icons are bundled for the tree.
Search expands matches; clearing search restores the manually expanded tree. Right-click
an item or category (Shift+F10 on keyboard) to filter its category. Enter/double-click or
dropping into the fitting panel sends an intent to GUI state; unavailable installation never
mutates a fit or pretends to succeed. The adapter supplies compatible ammunition and skill
requirements from the Host; the browser can filter ammunition, while skill display,
undeclared capabilities and abyssal catalogs remain unavailable. These intents are not
saved in metadata drafts.
`src/lib/catalog/host.ts` adapts the published `fit-eval-v1` Host `catalog.search`,
`catalog.type`, `catalog.charges` and `engine.info` payloads to the UI catalog. It preserves
actual type/group identities, requirements and compatible charges. Exact upstream
3bb534cb supplies official type/group/category language maps and attribute/unit metadata.
Labels react to all seven language preferences; zh-TW uses the pinned OpenCC converter,
and absent selected entries fall back only to English. Stable IDs/path keys, English
ordering, all-language query semantics and Host continuation offsets are preserved.
Item-info displays explicitly labelled raw, unfitted static values, not fit calculations;
absent metadata remains unavailable. User/fit/pilot/plan names, notes, tags and fitting
inputs are opaque. Hull slots/hardpoints come only from native Host declarations; null
counts and unsupported subsystem contributions are not guessed. Module menus offer
`metadataStates`, while edits validate `acceptedStates`; explicit persisted/share states
are never silently clamped. No legacy session/output
fields are used. Remaining development-only game-term consumers are recorded under
[#45](https://github.com/TDGOTT-K/NewFitLabGui/issues/45) in the [localization boundary](src/lib/i18n/README.md).

Inspector direct units (#144, the bounded direct-attribute slice of #109) use whole official `attributeInfo[id].unit.displayName`
labels for the current hull, with strict attribute name/unit identity checks:

| Final stat | Attribute ID | Unit ID |
| --- | --- | --- |
| hp.shield / hp.armor / hp.hull | 263 / 265 / 9 | 113 |
| cap.capacity | 482 | 114 |
| signature / lock.range | 552 / 76 | 1 |
| lock.scanres | 564 | 102 |
| drone.bay_m3 | 283 | 9 |
| drone.bandwidth_total_mbit_s | 1271 | 128 |

The historical fe828641 direct-unit fixture was reviewed against
`src/NEngine.Dogma/Fit/FitStats.cs`, which read these final attributes without scaling
(Git blob `45f8e11bb58cb377b8439f1826c7b261139a7d13`,
SHA256 `22b341366173e60d5a71855d94f70b30ff6a9d319db8514ed866addbbfb2dfa5`).
The focused stdio acceptance checks all nine final stats against actual evaluated
attributes at zero/all-five skills and authenticates the official unit-only fixture.
Numbers always come from `FitResult.stats`, never catalog base attributes. Missing
unit metadata leaves the real number unlabelled; explicit empty labels remain distinct
from missing metadata. Missing/unsupported/nonfinite numbers remain unavailable, and
real zeros are preserved. Locale changes do not trigger RPCs, recomputation or writes.
That original slice did not use `includeStatInfo` or conversions. The current client requests
the optional `statInfo` output (#222): whole-output official labels take priority; when no
whole official unit exists, the engine's scale token describes the already-returned value.
For example, recharge remains seconds and speed uses output m/s rather than the raw
attribute's unit identity. Neither provenance attributes nor scale tokens trigger arithmetic.
Missing metadata never hides a returned numeric value. This display-only request flag is
not stored in personal fits or share formats; the original direct-unit fixture stays intact.

The fixed example catalog is gated by
`import.meta.env.DEV` and excluded from the production renderer bundle. Packaged Electron
builds use the preload Host catalog, with explicit errors when the engine is unavailable;
they never fall back to the display fixture or present mock results as live calculations.

The frozen `equipment-browser` region covers the complete dark browser. There is no
committed light-browser reference, so the light computed-style/search test is not a pixel
parity claim. For supplemental complete light-browser comparisons, start the isolated
`python tools/reference-server.py` and `npm run dev -- --host 127.0.0.1`, then run
`node tools/check-browser-light.mjs` on Windows. It compares the complete browser in
collapsed, header-button-hover, category-hover, expanded-category and search states using
the pinned Playwright screenshot comparator and the unchanged 2% limit at 1440x900.
Images stay in memory; API state reads use only `reference/fixture.json`, and calculations
and writes are blocked. This live-fixture check is not part of frozen-reference CI and does
not compare unavailable capability menus. Enabling a frozen light-browser CI region
requires an operator-supplied immutable reference; this PR does not create or refresh one.

Fitting modules use `FitInput` rack/index/state/chargeTypeId; drones and cargo use separate
GUI inventory state. Install/remove, module and rack states, ammo association, inventory
counts and undo/redo share the same history as name/tags/notes. Empty slots and ammo rows
select browser filters; Enter/double-click and internal drag/drop apply edits only when
the supplied catalog provides the required metadata. External drops are ignored.
Rack layout, supported module states, drone identity and compatible ammo come from the
catalog adapter, never renderer game formulas. The Host supplies native layouts, meaningful
and accepted module states, drone identities, rack and compatible-charge metadata.
Rack-filtered search checks returned Host metadata in bounded 50-type pages with one lookup
in flight, stops queuing metadata when superseded, and preserves raw continuation offsets.
The development-only fixed Rifter slot/hardpoint presentation reproduces the visual fixture,
not live fitting capability, and cannot authorize installation. Production has no layout mock.
Cargo may carry catalog-resolved items and is sent as ordered `quantity` stacks, retaining
duplicates; drone activation is a GUI request count, not engine confirmation. Host values
remain in the evaluation result and inspector; prices remain unavailable,
and no computed zeroes are invented. The public turret/launcher heading
icons are bundled from the frozen UI assets.
Desktop save/reopen persists the entire request and metadata. Opening a saved fit atomically
remembers its selection without rewriting equipment or metadata, even without another save.
The selected saved fit opens
and evaluates after main-process restart. Equipment edits remain in-memory in browser
development only; its metadata-only draft message explains that boundary.

For supplemental fitting comparisons, start the same isolated reference server and GUI dev
server described above, then run `node tools/check-fitting-parity.mjs` on Windows. It checks
the complete fitting panel in dark/light initial, selected-slot and scrolled-inventory states
at 1440x900 using the pinned comparator and unchanged 2% limit. Screenshots stay in memory,
API reads are fixture-only and calculations/writes are blocked. This supplements, but does
not replace, the enabled frozen `fitting-slots` CI check. No baselines are created or refreshed.

```sh
npm ci
npm run dev
npm run build
npm run desktop
npm run ci
npm run test:visual
```

Desktop development: set `FITLAB_DEV_URL=http://127.0.0.1:5310` before `npm run desktop`.
Without that variable Electron opens the build in `dist/`.

Electron main starts one long-lived `ne serve --stdio` child with JSON-RPC request IDs
and correlated newline-delimited responses. The sandboxed renderer has only fixed,
allowlisted engine preload operations plus restricted external-link/provider operations; it cannot
select executables, IPC channels or Node APIs. Startup,
process exit, timeout, protocol and RPC errors expose stable codes and sanitized messages;
raw diagnostics and RPC error data stay in main. A broken stream is retired
until app restart. Unsupported stats remain absent, with `schemaVersion`, `engineVersion`,
`dataBuild` and `unsupported` preserved from the Host.

Install the NewFitlab CLI containing merged engine PR #324 or newer and make `ne`
available on PATH. Main-only environment configuration supports `FITLAB_ENGINE_EXECUTABLE`
and `FITLAB_ENGINE_CWD`. For a framework-dependent CLI, set the executable to the compatible
`dotnet` binary and `FITLAB_ENGINE_DLL` to `NEngine.Cli.dll`; it receives `serve --stdio`.
Set `NENGINE_STATIC` to the engine's public static-data binary, or launch from a directory
containing its `.cache/static/current.bin`. Paths never come from renderer requests.

After `npm run build`, run `npm run test:host` with the same runtime/data configuration.
This required integration check fails when the engine is missing; it never silently skips.
It evaluates the fixed `reference/fixture.json` Rifter against the real Host, compares
versions/results, exercises catalog and ammunition lookup, request-error recovery and child
termination, and checks the actual Electron preload boundary. The acceptance flow picks
Rifter, fits each native rack, charges, drones and cargo, compares CPU/PG/shield HP against
CLI evaluation, saves, restarts Electron main and asserts identical input and results.
Personal actions/imports and strict labelled-control overflow run in seven locales and
both themes on the real Host; screenshots are review evidence, never baselines.
Unit tests additionally cover
malformed replies, fragmented UTF-8, out-of-order correlation, startup, timeout and shutdown.
No personal saves or whole-engine rule tests are used.

### Reviewed persistent Host for GUI CI

After the unchanged GUI checks/build and visual tests, CI verifies and runs `npm.cmd run
test:host` against `D:/AI/ar-gui/host-runtimes/newfitlab-3bb534cb02bfd1214e23e8e5e4718cbd303dfc5f`, outside the runner
workspace. Only that step receives `DOTNET_ROOT=<root>/dotnet`,
`FITLAB_ENGINE_EXECUTABLE=<root>/dotnet/dotnet.exe`,
`FITLAB_ENGINE_DLL=<root>/cli/NEngine.Cli.dll`, `FITLAB_ENGINE_CWD=<root>` and
`NENGINE_STATIC=<root>/data/3503375.bin`. No cross-repository token, private checkout,
download or engine build occurs during CI. There are no machine-wide environment changes
or service restarts. The owner-only runner guard, permissions and timeout remain unchanged.

The artifact contains the **entire** CLI Release output from the clean isolated build of
NewFitlab commit `3bb534cb02bfd1214e23e8e5e4718cbd303dfc5f` (accepted main including #941), all
14 actual fitting schemas and source provenance, upstream SDK/source locks, public
`3503375.bin`, a complete Microsoft Windows x64 .NET **10.0.12 runtime distribution**
(not just `dotnet.exe`), and `provenance.json`. The build used SDK **10.0.401**;
two fresh detached clones with separate fresh locked NuGet restore caches independently
reproduced all 34 managed/native/configuration/debug/signature/license output files byte-for-byte.
`ContinuousIntegrationBuild` plus a common debug/source `PathMap` normalizes SourceLink
metadata without modifying source or game rules. The runtime ZIP is independently checked against Microsoft's
10.0 release metadata SHA-512 before extraction; its URL/digest are retained in provenance.
No shared engine checkout/configuration, saves or accounts are copied.

Public SDE provenance is upstream `data/source-lock.json`: build 3503375, source ZIP
99,102,935 bytes, SHA-256
`ae0c9a8f2b695f3d425fa32db3f6087e6c8e7094e016d9c7f78b147a30a182d2`.
The exact 3bb534cb importer reimported that ZIP in isolation: the binary with the candidate's
current metadata tails is 162,102,456 bytes, SHA-256
`a746e52360815e1e1be48054be63238083272789262c1dd6d834e46a4a8dd64c`.
The tested CLI DLL hash is
`302042e12b8e106df4236fe3da2d7bf321c837057f0b77ceed5978512c08a096`;
the DLL alone is **not** a complete artifact.

One-time authorized provisioning uses `tools/stage-host-artifact.ps1 -Source <isolated-checkout>
-RuntimeArchive <reviewed-official-runtime-zip> -CandidateLock <reviewed-candidate.json>
-CliEvidence <independently-reproduced-cli.json> -RuntimeReviewDirectory <fresh-isolated-path>`.
The candidate has the lock's exact commit/runtime/public-data identity fields plus
`schemaFiles: [{path, bytes, sha256}]` for **every actual upstream fitting schema**, not
only the contracts already consumed by the GUI. Its destination must be
`D:/AI/ar-gui/host-runtimes/newfitlab-<full-40-character-commit>`. All values come from
reviewed producer evidence; never derive a trusted pin from unchecked artifact bytes.
The script requires the exact clean commit and matching
independently rebuilt CLI/public-data hashes, copies the complete CLI output, checks the
complete official runtime archive/compatibility before staging, and refuses an existing destination.
It does not build or modify the source checkout. This is a provisioning tool, never a CI step.
Before creating the destination or copying any CLI file, it authenticates the **complete**
CLI inventory, sizes and SHA-256 hashes against the independently reviewed CLI evidence.
It also authenticates the complete source schema set and public data. Runtime review
extraction must be fresh and outside upstream source/persistent artifacts; neither source
nor old artifacts are written. Partial failures and review directories are retained, not cleaned.
Git's clean-tree
check does not authenticate ignored build output. This separate evidence was independently
reproduced from an independent fresh isolated clone of the exact commit with SDK 10.0.401 and a fresh
locked NuGet restore: all 34 Release files matched the first clean build byte-for-byte, including managed
and native dependencies, PDBs, configuration and signature sidecars. Windows `PathMap`
normalized debug/source paths for deterministic PE/PDB comparison only;
no code/game-rule changes or shared checkout/configuration writes were needed. CI also
checks this independent inventory. Stale/tampered or extra dependencies are rejected, even
if the source tree is clean; never create this evidence solely from unchecked staging bytes.
For CLI upgrades, independently reproduce/review a complete build and update this evidence
alongside the artifact lock and workflow; do not regenerate it to bless a mismatch.
For each rotation the verifier requires exact schema inventory/bytes/hashes and checks
every checked-in `src/lib/engine/contracts/` schema byte-for-byte against the candidate.
A changed contract fails until its typed decoder/consumer is reviewed and rebound.
Git preserves these reviewed schema bytes without platform newline conversion; do not
normalize them to make a candidate comparison pass.
The historical fe828641 compatibility branch in the verifier is limited to that old commit;
the current pin requires all 14 schemas, with all ten GUI-consumed contracts byte-bound.
`tools/compare-host-builds.ps1` is a historical fe828641/SDK10.0.401 helper: do not run it
unchanged for this candidate. The current independent comparison commands/identities are
retained in `tools/host-cli-files.json`; candidate staging does not create comparison evidence.
`tools/host-artifact-manifest.json` separately exposes
the complete reviewed manifest in Git. The manifest SHA-256 is
`e33de09aed77ba7d1994d5366ad6e08e0da7d9fd07fbf7198a32ea0fc735e02e` (250 files).
Older `newfitlab-2469ce99`, `newfitlab-411430f9` and `newfitlab-fe828641` artifacts are preserved unchanged.
Only the independently revalidated official Microsoft runtime ZIP was reused read-only
from the old artifact; no older generated binary or shared cache was reused. The freshly
imported current binary has its own candidate-specific byte count/hash.

Backend packaging/verification was supplied by engine815 in
[#222's authoritative intake](https://github.com/TDGOTT-K/NewFitLabGui/issues/222#issuecomment-6462729879).
This GUI adoption is not GUI runtime/native/visual/full-CI acceptance. The post941 missile
response permits `source:null` ONLY for `unavailable/notAdmitted`, preserving fit issues and
null values. Capacitor outputs retain the physically admitted remainder and issues, with
average issues nested under `usage.issues`; errors do not imply zero or whole-request failure.
The curve remains unavailable pending engine#943 (no samples in discrete-v1). Average roots/
stability remain reference gaps; fitted missile/fighter reference rows/comparisons remain zero.
Review the resulting provenance and every file in `manifest.json`, then pin the manifest's
SHA-256 in `tools/host-artifact-lock.json` through code review. The manifest covers all
artifact files, including provenance and the official runtime ZIP; the manifest itself is
anchored by its digest in Git. Do not just regenerate a manifest to accept altered bytes.

With the five environment values above, `node tools/verify-host-artifact.cjs` performs a
read-only verification of the pinned manifest, exact inventory, sizes/hashes, schema,
commit/data/runtime provenance, environment paths, runnable .NET and live `engine.info`
identity. CI prints `whoami` and repeats this check under its actual runner account, then
runs all real Rifter/catalog/error/exit/sandboxed-Electron tests, plus official maps,
real missing-locale fallback, attribute/unit metadata, non-ASCII searches and continuation
checks. Fourteen real sandboxed-Electron locale/theme cases verify reactive hull/fitted
equipment/charge/inventory labels, unchanged portable inputs/user text, and overflow at
1440×900. Browser/item-info screenshots are review-only evidence, uploaded when selected as
`official-host-catalog-seven-locale-review` or reviewed locally; they never replace frozen references.
Missing, unreadable,
incomplete, incompatible, linked, unmanifested or hash-invalid artifacts fail the job;
there is no skip, mock fallback or invented engine value. Unit tests also demonstrate
missing artifacts, incompatible runtime/provenance and byte/manifest tampering fail,
without changing the persistent installation or weakening real integration coverage.

For protocol upgrades, stage a separately reviewed artifact under a **new exact commit-named
directory**. Update the lock, step paths, provenance expectations and tests in the same PR;
verify hashes and run all GUI/visual/Host gates under the runner identity before acceptance.
Never overwrite the current reviewed directory in place, point CI at a temporary worker
checkout, change global service state or commit artifacts/data/secrets to this repository.
If runner access is denied, request read/execute access to the exact artifact directory
for the identity printed by CI; do not bypass checks or alter services.

References use `reference/fixture.json`, not personal saves. Start
`python tools/reference-server.py`, then `npm run capture-reference`. The reference source
defaults to `D:/AI/GPT6/EVE-FitLab`; override `FITLAB_OLD_ROOT` if necessary.
Reference generation is a deliberate operator action, never a CI repair.
`npm run test:visual` compares implemented regions against committed old screenshots;
pending regions are listed as skipped, not counted as completed work.
The implemented inspector reference shows unavailable calculations: it validates geometry
and that state only, not normal numeric results. Real Host numeric-state acceptance runs
separately in `test:host`. New baseline capture requires operator review. The legacy source is never a
production API.
With the isolated reference server and GUI dev server running, run
`node tools/check-inspector-light.mjs` on Windows for a complete light unavailable-state
comparison at the same 2% limit. Images stay in memory, calculation/write requests are
blocked, and state reads use only the fixed fixture. This supplemental check does not
claim frozen light-reference coverage or successful numeric-state acceptance.

CI runs on the dedicated Windows runner tagged `newfitlabgui`. Only owner-originated
events from this private repository may execute on the operator's computer.

Review screenshot artifacts retain their three existing names with three-day retention.
Artifact transport is non-blocking: a rejected upload (including account storage quota)
does not fail an otherwise successful job. Tests, builds, visual/real Host checks and
lossless evidence packing remain blocking; this does not waive screenshot review.
The three review archives upload only for PR changes to renderer/UI/locale or capture inputs
(`src/` except policy-only `src/ci/`, `public/`, `desktop/`, `reference/`, visual/Host/fixture
tests, app/build manifests/configuration and capture/locale generation tools). Docs-only
and other non-UI PRs still run every gate and pack every screenshot, but skip those uploads.
The selector resolves the merge-base of the exact event base/head commits and compares
that common ancestor to the PR head using a complete local Git diff, including all PR
commits and both sides of renames/deletions, not unrelated new UI changes on main.
Missing objects or a missing common ancestor fail closed; no paginated API or empty-list
fallback can silently skip evidence.
Non-PR main pushes conservatively upload all three. Existing owner/private/non-fork
runner restrictions and read-only permissions remain unchanged. `visual-failures` stays
conditional on `failure()` and its upload is also non-blocking.
Each contains one or more lossless Brotli-compressed tar archives and matching manifests.
Settings directories use stable numbered names such as `settings-001.tar.br` (a single
directory retains `settings.tar.br`). Share and Host keep their original single archives
and 12/72 MiB whole-group budgets. Settings directories are kept together and sorted by
path, independently of filesystem enumeration order. `<group>.set.json` records the complete
inventory and all archive names, sizes, and hashes so missing parts cannot go unnoticed.
Every archive remains under the unchanged 120 MiB transport cap. Compression does not change
any PNG, filename, scroll position or screenshot assertion. Every original `test-results`-
relative path remains a separate tar entry, including byte-identical images. Each manifest
records the exact PR head (or push commit), group/directory counts and byte totals, each PNG's
SHA-256 and the archive's SHA-256. CI independently reopens each archive and verifies the
union against the complete original screenshot inventory and declarations before uploading.

Visual CI samples capacity once before launch. With at least four logical CPUs and 3 GiB
of free physical memory, it may overlap a second group of independent browser specs.
All desktop, clipboard and screenshot work stays on the original worker. New files default
to that group. Under memory pressure the original single-worker schedule applies.
Both modes run the entire new suite and preserve the old capture project.

Use the complete directory from a downloaded/unzipped artifact **or** local evidence
produced at the exact reviewed head by the same `npm run test:visual -- --reporter=list`,
reviewed `npm run test:host` and `node tools/review-evidence.cjs pack test-results output/review-evidence <head>`
capture/pack commands. A quota rejection or intentional non-UI upload skip is not a reason
to recreate images, omit locales/themes/states or accept an unverified subset. Record the
source head separately from any runner synthetic merge SHA/tree and verify all group
manifests/hashes and exact PNG unions with this checkout's built-in Node tool:

```powershell
node tools/review-evidence.cjs verify-group <artifact-directory> <settings|share|host> <expected-40-character-head>
node tools/review-evidence.cjs restore-group <artifact-directory> <settings|share|host> <new-destination> <expected-40-character-head>
```

Single-archive inspection and restore remain available:

```powershell
node tools/review-evidence.cjs verify <archive-stem>.tar.br <archive-stem>.manifest.json <expected-40-character-head>
node tools/review-evidence.cjs restore <archive-stem>.tar.br <archive-stem>.manifest.json <new-destination> <expected-40-character-head>
```

Restore verifies the complete archive before writing and refuses any existing destination;
its parent must exist. `restore-group` verifies every part before creating one unified
destination retaining the original layout. Unsafe/colliding paths, links, corruption and
trailing data fail. Complete-set verification also rejects missing
or stray archive/manifest files and checks the exact PNG union, including optional scroll shots.
The restored PNGs retain their original paths and bytes and can be opened normally.
Packaging never deletes or rewrites screenshots. A packaging/verification failure remains
a CI failure and the existing original-path uploads preserve available evidence; missing
screenshots after an early failure are reported explicitly. The final always-run report
prints the run/attempt, source head, runner checkout SHA, pack/upload outcomes and exact
absolute `test-results` and `output/review-evidence/{settings,share,host}` paths to both the
job log and summary, including skipped/rejected uploads. These self-hosted runner paths
are ephemeral, not new permanent retention: later checkout/cleanup may replace them.
The report checks and states whether each directory exists; it does not claim evidence
exists after an early failure or change any cleanup policy. Preserve the exact capture
before replacement when local review is required. The overall job must still finish
within 30 minutes; completed test steps alone do not make a cancelled run acceptable.

### Local review retention and operator rotation

The active review store has a 3,000,000,000-byte ceiling, not an allocation. The
installed guard still accounts for both runners, active jobs, scratch and review data
against the shared 10 GB active budget with a 1 GB free floor, and retains its C: and
D: operating floors. The early check projects 300 MB for a selected review capture
or 32 MB for diagnostics against both the review ceiling and the shared guard. The
review reserve is based on a complete 284.6 MB capture; actual capture sizes can vary.
Before writing, the final check projects only new objects and the manifest, including
the temporary hardlink overlap in the shared logical byte count. A denied publication
leaves source evidence protected. A later publication reuses matching objects by hash.

For a held full pack, keep the original checkout, screenshots and failed provider
result. Match the archive hashes to the provider pack step and the exact run, attempt
and head to the evidence report. To estimate the required space, set `GITHUB_RUN_ID`,
`GITHUB_RUN_ATTEMPT`, `EVIDENCE_HEAD`, `PACK_OUTCOME`, `REVIEW_SELECTED`, and the four
`UPLOAD_*` variables for the intended retention. For a full pack use
`PACK_OUTCOME=success`, `REVIEW_SELECTED=true`, the three group outcomes `failure` and
`UPLOAD_FAILURES=skipped`. Use the read-only
`node tools/retain-review.cjs --plan <held-checkout>` estimate. Add 300 MB to the
reported `additionalBytes` (objects plus manifest) to size rotation.

The operator selects closed runs with a recorded evidence review. While both runners
are idle and the lease is absent, generate a fresh held inventory and a read-only
rotation plan. Direct the inventory to the operator's designated scratch directory:

```powershell
python -B tools/reclaim-review.py inventory | Set-Content -Encoding utf8 <operator-scratch/held-inventory.json>
python -B tools/reclaim-review.py rotate --generation <new-generation> --reviewed <run-attempt> --protect-inventory <operator-scratch/held-inventory.json> --required-free-bytes <bytes>
```

Repeat `--reviewed` for additional closed runs. Rotation verifies the supplied
inventory against all pending held GUI evidence. It rejects omitted, incomplete or
stale inventories. With enough physical disk space, copy only `archiveFiles` from
`D:/FitLabData/review` to the same relative paths under
`D:/FitLabData/review-archive/<new-generation>`. Use independent copies and keep
existing generations intact. Rerun the same dry run to verify all cold hashes and
review the exact `removeFiles`, `freeAfterBytes` and `shortfallBytes`. Once
`missingArchivePaths` is empty and `shortfallBytes` is zero, the operator may rerun
with `--apply <token>`. The tool checks the plan again under the shared storage
lock and requires the lease to be absent. It preserves survivor references, protected
held hashes, and unreferenced files from interrupted publications. If rotation stops
partway, do not retry apply. Keep the operator window, check the cold copies against
the verified plan and restore missing objects before missing manifests. Generate a
fresh inventory and plan again. The plan's free-byte figures are for the review store;
they do not predict physical reclaimed space or replace normal shared admission.

After rotation, the operator can publish a complete, successful held pack:

```powershell
python -B tools/reclaim-review.py recover-packed --run <run-attempt> --head <exact-40-character-head>
```

The command locates only the specified held checkout, refuses any active lease,
holds the installed exclusion lock throughout verification and publication, checks
shared admission, projected writes and the 300 MB reserve, and verifies archive hashes and all PNG
unions against the held `test-results` using the checkout's lossless verifier.
It publishes objects before the manifest and does not alter the held source. Use a
revision with the same evidence registry as the original pack. Confirm the manifest
and its hashes after publication; the original provider result remains unchanged.
A new attempt must pass the normal required checks.

The historical 17a355a baseline inventory contained 890 settings PNGs, 84 share PNGs and 308 Host PNGs
(1,282 separate paths). Its measured inventory (211,649,314 settings bytes,
11,761,596 share bytes and 78,141,164 Host bytes), verified archives were 114,245,827 bytes
(settings), 10,208,158 bytes (share) and 53,113,827 bytes (Host), produced and independently
checked in 13.899 seconds. For #141, read-only measurement of the preserved #140
f908749/run40165609367 originals reproduced 64,312,505 bytes for 392 Host PNGs;
their complete union with #136 f2a7270's existing 31 PNGs measured 67,403,208 bytes
with the unchanged lossless algorithm, leaving 8,094,264 bytes below 72 MiB
(75,497,472 bytes). This cross-head capacity diagnostic is not a successful CI pack;
the original #140 run still failed and has no Host pack. Current limits (120 MiB per settings archive, 12/72 MiB per complete
share/Host bundle,
60 seconds packaging and full verification) are CI failures if exceeded; they never permit
omitting evidence. The prior raw settings artifact grew from 442 paths/97.9 MB on #61 to
792 paths/185.4 MB after fitting and 890 paths/207.7 MB after EquipmentBrowser. The latest
uncompressed-path transport spent 716, 64 and 269 seconds respectively on settings, share
and Host. The measured lossless payload projects roughly 6.6, 0.9 and 3.1 minutes
at those observed per-group rates, leaving a small but measurable margin within the same
30-minute end-to-end limit. Upload errors are non-blocking, but exceeding the overall
timeout/cancellation is not successful validation; diagnose transport without skipping
screenshots, relaxing pack budgets or accepting a cancelled run.
