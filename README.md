# NewFitLabGui

EVE FitLab desktop UI for the NewFitlab engine. Svelte 5, TypeScript, Vite and Electron.
The header, fitting library (tree, rows and light theme), workbench title/editing actions
and status footer are implemented. The equipment browser has search/tree/filtering and
edit-intent interactions with frozen dark visual parity; light validation is supplemental.
The ship image and inspector resource/stat layout are implemented for unavailable-engine
results only, with frozen dark parity and supplemental light checks. Normal numeric
resource/stat rendering is not accepted or claimed complete.
The fitting-slots region is implemented with frozen dark parity and supplemental dark/light
layout checks, including the scrolled drone/cargo area.
Other regions
are explicit pending entries in the visual manifest and are delivered through GitHub issues.
Electron connects to the versioned NewFitlab `fit-eval-v1` stdio Host. Browser-only
development retains an explicitly labelled unavailable mock; it is not a live calculation.

The library uses the fixed non-personal `reference/fixture.json` examples and a local
display-only snapshot of public ship names and categories in `src/lib/library/catalog.json`.
It supports category expansion/filtering, tag filtering, search and keyboard selection.
Expansion preferences use a separate `fitlab.examples.*` key; personal saves are never read
or written. Selecting an example opens the workbench title and footer. Name, tags and notes
support editing, undo/redo and local draft saving under `newfitlab.gui.fixture-drafts.v1`.
Drafts survive reloads but never replace the frozen library example or write legacy saves.
Pilot/loadout selection, export and scenario controls explain that they are not connected.
Valuations remain unavailable because the Host does not supply prices. The
reference Rifter icon is bundled from the public EVE image service for deterministic rows.
The inspector also bundles its public Rifter render; it never fetches ship art or private
data at runtime. Resource, attribute and price values remain unavailable, without zero
fallbacks or private transport details. Inspector evaluation uses only `EngineClient`;
Electron uses `HostEngineClient`, preserves results and versions, and surfaces safe failure
codes. Normal numeric rendering remains pending. Browser-only production is disconnected.
Ship actions and scenario settings explain their unavailable capabilities rather than
pretending that equipment installation or scenario calculations succeeded.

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
actual type/group identities, requirements and compatible charges. Category labels use
Host category IDs because category names are not declared. No legacy session/output
fields are used. The fixed example catalog is gated by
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
catalog adapter, never renderer game formulas. The Host supplies rack and compatible
charge metadata, but does not declare layouts, supported module states, inventory edit
capabilities or rack-filtered search. Those capabilities remain unavailable.
The development-only fixed Rifter slot/hardpoint presentation reproduces the visual fixture,
not live fitting capability, and cannot authorize installation. Production has no layout mock.
Cargo may carry catalog-resolved items and is sent as ordered `quantity` stacks, retaining
duplicates; drone activation is a GUI request count, not engine confirmation. Host values
remain in the evaluation result; normal numeric UI rendering and prices remain unavailable,
and no computed zeroes are invented. The public turret/launcher heading
icons are bundled from the frozen UI assets.
Equipment/inventory edits are in-memory only. Save/reload continues to persist only
name/tags/notes under the independent GUI draft key, and the save message explains this
boundary when equipment or inventory is present. No legacy saved-session fields are read.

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
and correlated newline-delimited responses. The sandboxed renderer has only five fixed
preload operations; it cannot select executables, IPC channels or Node APIs. Startup,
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
termination, and checks the actual Electron preload boundary. Unit tests additionally cover
malformed replies, fragmented UTF-8, out-of-order correlation, startup, timeout and shutdown.
No personal saves or whole-engine rule tests are used.

References use `reference/fixture.json`, not personal saves. Start
`python tools/reference-server.py`, then `npm run capture-reference`. The reference source
defaults to `D:/AI/GPT6/EVE-FitLab`; override `FITLAB_OLD_ROOT` if necessary.
Reference generation is a deliberate operator action, never a CI repair.
`npm run test:visual` compares implemented regions against committed old screenshots;
pending regions are listed as skipped, not counted as completed work.
The implemented inspector reference shows unavailable calculations: it validates geometry
and that state only, not normal numeric results. A separate scoped issue must add numeric-state
acceptance. New baseline capture requires operator review. The legacy source is never a
production API.
With the isolated reference server and GUI dev server running, run
`node tools/check-inspector-light.mjs` on Windows for a complete light unavailable-state
comparison at the same 2% limit. Images stay in memory, calculation/write requests are
blocked, and state reads use only the fixed fixture. This supplemental check does not
claim frozen light-reference coverage or successful numeric-state acceptance.

CI runs on the dedicated Windows runner tagged `newfitlabgui`. Only owner-originated
events from this private repository may execute on the operator's computer.
