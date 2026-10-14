# Old FitLab interaction specification

Research for [NewFitLabGui #66](https://github.com/TDGOTT-K/NewFitLabGui/issues/66). This describes the old source's behavior. It does not compare the new GUI, recommend changes, decide feature cuts or authorize implementation.

## Scope, provenance and evidence

The old source root is `D:/AI/GPT6/EVE-FitLab`; all `path:line` citations in these chapters are relative to that root, with inclusive line ranges. Its Git HEAD is `adba8f9b5ef54dc3e0cab5dc00263c469680507f`, but **the on-disk public source differs from that commit and includes additional source**. The observations describe that on-disk checkout, not a clean reconstruction of HEAD. For example, current `app.js` has 967 lines and `index.html` has 7. [Source coverage and SHA-256 fingerprints](old-fitlab-source-coverage.md) identify the inspected edition; future readers should check fingerprints before trusting line numbers. No old source was modified.

The documentation branch starts at `b36a2beefaea2194936a4f145a9d3f983676bb38`, current `origin/main` after PR #71. Neither frozen screenshots nor real saved data were used to supply missing behavior. Source that reads files, browser storage, accounts, tokens, catalogs or recordings is described as a capability; those stores were not opened. No app/agent/helper/build/preview/runtime was launched. Source-described success is not a runtime verification claim.

The owner [explicitly dropped the after-hours easter egg](https://github.com/TDGOTT-K/NewFitLabGui/issues/66#issuecomment-6132802789) (下班跃迁, `after-hours-ui.js` / `after-hours/`). It is inventoried **dropped by owner**, with **no interaction spec**. Other features remain in the inventory. The sandbox entry's deployment URL overlaps `after-hours/`; a directory name is not evidence that the owner dropped the independent battle/service/agent capability (`sandbox-preview-entry.js:1–10`; `server.py:305–313`). Generated sandbox deployment/source equivalence remains unverified.

The coordinator's assigned research scope excludes NewFitlab project/session access; this restriction is separate from issue #66's requested interface mapping. Its `docs/ARCHITECTURE.md` §8 and the actual `EngineSession`, `NEngine.Cli`, `NEngine.Mcp` contracts were not inspected. Each old agent tool/command has an **explicit unverified destination gap, no owner assigned**, rather than a guessed mapping. Dynamic native tools and manifest-discovered commands remain discovery-evidence gaps; no forbidden runtime was used to enumerate them.

Layers used below: **UI** = browser presentation/input, including visual experiments; **service** = local backend/desktop/network/storage/facade; **engine** = authoritative native computation/validation, or legacy calculation code as explicitly labelled. A multi-layer row identifies a flow across boundaries, not UI ownership of formulas.

## Reading order and screenshot coverage

Phase 1 is written first in [fitting workflow](old-fitlab-fitting.md): library, create/switch, title/save, browser, slots and inspector. The inventory below covers remaining areas as well; their interaction chapters are included here rather than silently deferred.

| Frozen screenshot (exact basename in `reference/old-ui/`) | Interaction chapter |
| --- | --- |
| `library-tree.png`, `library-row.png`, `library-light.png` | [Fitting: browse/create/row actions](old-fitlab-fitting.md#library-library-tree--library-row--library-light) |
| `fitting-title.png`, `header-fitting.png` | [Fitting: title/pilot/plan/save](old-fitlab-fitting.md#fit-title-pilot-tags-and-explicit-save-fitting-title--header-fitting); [shared shell](old-fitlab-other-areas.md#shell-settings-desktop-and-downloads-header-library--header-fitting) |
| `equipment-browser.png` | [Fitting: equipment browser](old-fitlab-fitting.md#equipment-browser-equipment-browser) |
| `fitting-slots.png` | [Fitting: slots, installation and drag/drop](old-fitlab-fitting.md#slots-installation-and-dragdrop-fitting-slots) |
| `fitting-inspector.png`, `fitting-status.png` | [Fitting: inspector/status](old-fitlab-fitting.md#inspector-and-status-fitting-inspector--fitting-status) |
| `characters.png`, `header-characters.png` | [Characters/plans](old-fitlab-characters-plans.md); [shared shell](old-fitlab-other-areas.md) |
| `item-info.png` | [Item information](old-fitlab-other-areas.md#item-information-window-item-info) |
| `settings.png`, `about.png` | [Settings/about/desktop](old-fitlab-other-areas.md#shell-settings-desktop-and-downloads-header-library--header-fitting) |
| `header-library.png`, `header-light.png` | [Shared navigation/theme](old-fitlab-other-areas.md#shell-settings-desktop-and-downloads-header-library--header-fitting) |

These are all 16 frozen screenshots. Screenshot names group the spec; screenshots are not interaction evidence. Features without a screenshot have their own entries below.

## Complete source feature inventory

Every row links the detailed actions, cancel paths, states, rules and persistence to a chapter and gives old source anchors. Distinct commands within a feature are enumerated in its chapter, especially the agent registry. Dormant/export-only surfaces are retained as such; their presence is not asserted to be a current navigation route.

| Feature / entry surface | Layer | Specification / old evidence |
| --- | --- | --- |
| Navigation, hash routing, scroll restoration, working-draft restore | UI | [Fitting](old-fitlab-fitting.md), [shell](old-fitlab-other-areas.md); `app.js:403`, `461–486`, `878–879`, `952–967` |
| Library hull/group tree, expansion, tags/untagged/AND filters, search, draft rows, valuation | UI + service | [Fitting](old-fitlab-fitting.md); `library-tree.js:8–64`; `app.js:442–486`, `873–875` |
| Create personal fit: explicit hull → naming/tag form → unsaved editor; switch fit | UI | [Fitting](old-fitlab-fitting.md); `app.js:403`, `488–504` |
| Library row/blank menus: rename, notes, copy/paste, delete, create/import/export/share | UI + service + engine persistence | [Fitting](old-fitlab-fitting.md), [exchange](old-fitlab-exchange.md); `app.js:858–875` |
| Title rename, notes, tag editing and pilot/plan snapshots | UI | [Fitting](old-fitlab-fitting.md), [characters/plans](old-fitlab-characters-plans.md); `app.js:507–526`, `598–610`; `fit-tag-input.js:1–17` |
| Explicit Save, serialized saves, working vs saved revision, late-owner protection | UI + service + engine | [Fitting](old-fitlab-fitting.md); `fit-save-controller.js:7–29`; `native-edit-history.js:88–104` |
| Equipment tree/search/filter, double-click/Enter/context install, item details | UI + service/catalog | [Fitting](old-fitlab-fitting.md); `app.js:175–197`, `365–371` |
| Noncommitting hover/focus/drop preview, resources/deltas, stale/error restoration | UI + service + engine | [Fitting](old-fitlab-fitting.md); `app.js:767–854`; `dom-patch.js:1–20` |
| Module/ammo slot selection, range/multiple selection, rack/batch menus, states/removal | UI + engine admission | [Fitting](old-fitlab-fitting.md); `app.js:127–162`, `747–765`; `module-state.js:1–6` |
| Drag copy/move/swap/unload, compatible targets, full slots/hardpoints/limits | UI + engine admission | [Fitting](old-fitlab-fitting.md); `app.js:159–225`, `385–394`; `slot-transfer.js:1–14`; `installation-limits.js:1–16` |
| Edit transaction, uncertain retry, undo/redo buttons/shortcuts | UI + service + engine | [Fitting](old-fitlab-fitting.md); `app.js:86–110`; `native-edit-history.js:27–61`, `87–107` |
| Magazines/ammo counts, scripts, identity/wear/spare-crystal stock and transfers | UI + service + engine | [Fitting](old-fitlab-fitting.md); `app.js:229–280`, `901–949`; `crystal-stock.js:1–38` |
| Drone stacks/launch counts, cargo quantities, special holds/folds/unavailable inventory | UI + engine capacity | [Fitting](old-fitlab-fitting.md); `app.js:634–712`; `drone-stacks.js:1–8` |
| Fitting resource/slot/calibration metrics; legality vs completeness/error status | UI + engine | [Fitting](old-fitlab-fitting.md); `app.js:114–125`, `282–299`, `423–424`; `analysis-status.js:1–10`; `slot-metrics.js:16–25` |
| DPS/EDPS, volley/damage/output selection, defense HP/EHP/target profile, motion/lock/sensors/remote groups | UI + engine | [Fitting](old-fitlab-fitting.md); `nengine-view.js:35–99`; `nengine-output-view.js:5–42`; `app.js:533–591` |
| Capacitor queries/chart hover, valuation, nested locked/deferred explanations and attack curves | UI + service + engine | [Fitting](old-fitlab-fitting.md); `app.js:407–421`, `626–631`; `explanations.js:1–134`; `dps-chart.js:3–58` |
| Tactical mode listbox and static fit mutation | UI + engine capabilities | [Other areas](old-fitlab-other-areas.md); `tactical-mode.js:10–41` |
| Scenarios/presets/dirty-save guards; targets/support/hostile fits; geometry/velocity/capacitor editor | UI + service + engine | [Other areas](old-fitlab-other-areas.md); `scenario-editor.js:1–57`; `target-map-controls.js:1–49`; `target-plane.js:7–65` |
| Fighter tubes/reserve/member quantities, deploy/recall/move/drag and per-ability output | UI + service + engine | [Other areas](old-fitlab-other-areas.md); `fighter-ui.js:1–174`; `fighter-output-selection.js:1–31` |
| Abyssal instance library/new/copy/edit/delete; base/material picker, edit/random/adopt/save, criteria estimate/trial/stop/resume | UI + service + engine | [Other areas](old-fitlab-other-areas.md); `abyssal-library.js:1–46`; `abyssal-workbench.js:1–108`; `nengine_mutations.py:24–90` |
| Item info nonmodal window, base/fitted/plan/traits/skills/effects tabs, move/close/focus | UI + service + engine | [Other areas](old-fitlab-other-areas.md); `app.js:304–353`; `item-info.js:15–56` |
| Characters/custom presets, skill category/search/learned filter, prerequisite levels, native SP/hover detail | UI + service + engine | [Characters/plans](old-fitlab-characters-plans.md); `character-manager.js:31–42`, `54–139`; `skill-points.js:2–31` |
| Character folders/order/clipboard, custom avatars/official portraits, fitting pilot picker | UI + service | [Characters/plans](old-fitlab-characters-plans.md); `pilot-folders.js:1–35`; `pilot-avatar-editor.js:1–16`; `pilot-picker.js:1–45` |
| Skills-only EVE SSO/PKCE/snapshot import and readonly/copy distinction | UI + service + engine snapshot validation | [Characters/plans](old-fitlab-characters-plans.md); `eve_sso.py:5–56`; `server.py:270–288`, `405–409`, `467–484` |
| Saved implant/booster plan workspace, draft/save/apply/restore/delete/copy, folders/order drag | UI + service | [Characters/plans](old-fitlab-characters-plans.md); `loadout-manager.js:16–165`, `222–243`; `plan-library-tree.js:9–79` |
| Implant/booster browser/slots/set install; side-effect chips/random roll/receipt verification, pilot, floating benefit summaries | UI + service + engine | [Characters/plans](old-fitlab-characters-plans.md); `plan-browser.js:8–59`; `loadout-manager.js:158–219`; `plan-affix-float.js:1–56` |
| Quick plan picker and separate dormant implant-modal export | UI | [Characters/plans](old-fitlab-characters-plans.md); `loadout-manager.js:246–265`; `implant-editor.js:5–42` |
| EFT text/file import/preview/pilot/error lines and copy/download export | UI + service + engine validation | [Exchange](old-fitlab-exchange.md); `text-import.js:1–29`; `eft_import.py:17–97`; `fit-text-export.js:1–9` |
| Fit image options/languages/copy/download, QR scan/drop/paste/multipart import, EVF4 and legacy EVFL1/EVF2/EVF3 | UI + service + engine | [Exchange](old-fitlab-exchange.md); `share-image.js:91–98`; `fit-image-code.js:1–55`; `compact-share-frame.js:2–33` |
| Complete fit package export/import with frozen references/source/hash/native replay witness | UI + service + engine | [Exchange](old-fitlab-exchange.md); `fit-package-ui.js:1–32`; `fit_package.py:5–85` |
| Plan text/image share and import, source/kind binding and new identity | UI + service + engine validation | [Exchange](old-fitlab-exchange.md); `plan-share.js:1–77`; `plan_share.py:9–41` |
| Independent sharing design panorama (development UI, not main menu) | UI + service | [Exchange](old-fitlab-exchange.md); `share-design.html:1`; `share-design.js:1–40` |
| Settings locale/theme, splitters, storage/open/migrate, about/public support copy | UI + service | [Other areas](old-fitlab-other-areas.md); `app.js:891–900`; `i18n.js:1–45`; `workspace-resize.js:1–33`; `storage_location.py:4–47` |
| Desktop splash/readiness/window controls/bridge/external links | Service + UI | [Other areas](old-fitlab-other-areas.md); `desktop/main.cjs:15–38`; `desktop/preload.cjs:1–9` |
| Updates, download progress/cancel/save/restart, pre-update save/backup/install safeguards | UI + service | [Other areas](old-fitlab-other-areas.md); `app-updates.js:2–36`; `desktop/update-runtime.cjs:5–32`; `desktop/update-controller.cjs:5–39` |
| Download center/recent popover, desktop vs browser export receipts/retry/history | UI + service | [Other areas](old-fitlab-other-areas.md); `download-center.js:1–69`; `desktop/download-runtime.cjs:2–24` |
| Startup/settings announcements, eligibility/read persistence and update routing | UI + public-network service | [Other areas](old-fitlab-other-areas.md); `app-announcements.js:1–64` |
| Local catalog/health/workbench/analysis/preview/attributes/curves/capacitor/valuation; library and distinct record persistence | Service + engine | [Boundary inventory](old-fitlab-other-areas.md#local-service-and-engine-boundary-inventory); `server.py:205–463` |
| Source-bound public ESI average market cache, stale/unavailable and auxiliary snapshot export | Service + engine valuation | [Other areas](old-fitlab-other-areas.md), [agents](old-fitlab-agents.md); `market_prices.py:1–53`; `nengine_valuation.py:5–23` |
| Legacy calculator adapter/projections alongside native route | Service + engine/legacy calculation | [Other areas](old-fitlab-other-areas.md); `server.py:41–50`, `85–188`; `workspace_view.py:1–60` |
| Dormant base-stat renderer with local estimates and HP/EHP toggle; no current main-app import | UI / legacy local calculation | [Other areas](old-fitlab-other-areas.md); `stats-view.js:3–23`; `stats.js:2–13`; current imports `app.js:1–47` |
| v7 agent API/CLI/MCP: 35 static operations with envelopes/revisions/paging/jobs | Service + engine | [Every operation](old-fitlab-agents.md#complete-v7-operation-registry); `agent_contract.py:47–93`; `fitlab.py:22–87` |
| Legacy agent MCP/CLI: eight tools/action aliases, raw native discovery, result storage, auxiliary CLIs | Service + engine | [Legacy and gap ledger](old-fitlab-agents.md); `agent_mcp.py:19–46`, `163–305`; `eve_sso.py:58–66` |
| Battle sandbox overlay navigation and independent recorded 2D replay | UI | [Extra surfaces](old-fitlab-extra-surfaces.md); `sandbox-preview-entry.js:1–10`; `sandbox-preview.js:18–57` |
| 3D scene sources/teams/placement/multiselect/history/generator/import/export/library/drafts | UI + service | [Studio](old-fitlab-extra-surfaces.md#3d-scene-studio-source); `experiments/sandbox3d/studio.js:75–82`, `138–281`; `sandbox_scenes.py:48–165` |
| Live sandbox policies/memory/manual commands/native feedback/step/pause/reset/session lifecycle | UI + service + engine | [Live battle](old-fitlab-extra-surfaces.md#live-battle-policies-and-manual-commands); `experiments/sandbox3d/live-workbench.js:5–118`; `sandbox_runtime.py:18–100` |
| Battle recording/export/import/indexed replay/seek/speeds and readonly commands | UI + service + engine-produced frames | [Recordings](old-fitlab-extra-surfaces.md#recordings); `experiments/sandbox3d/recording.js:1–59` |
| Visual asset gallery, standalone ship assembly/fighter/gate/drone/missile laboratory controls | UI / visual runtime | [Extra surfaces](old-fitlab-extra-surfaces.md#standalone-visual-laboratory-interaction-specs); `experiments/sandbox3d/art-gallery.js:26–81`; `experiments/ship-assembly/viewer.js:34–83`; `experiments/missile-chain/chain.js:47–56` |
| Field factory/bubble/disruption/layered/warp/shield and doomsday material/scene/player laboratories | UI / visual runtime | [Extra surfaces](old-fitlab-extra-surfaces.md#field-effects-factory-bubbles-layered-effects-warp-and-shields); `experiments/field-effects/field-library.mjs:9–59`; `experiments/field-effects/doomsday-player.html:4–14` |
| Public website/design copy: screenshot/sponsor modal, contacts copy/fallback, downloads/channel keyboard navigation/language | UI | [Extra surfaces](old-fitlab-extra-surfaces.md); `website/site.js:1–42`; `website/download.js:1–32`; `website/language.js:1–42`; `website-design/site.js:1–42` |
| After-hours easter egg (下班跃迁) | UI; **dropped by owner** | Inventory only, no spec. `app.js:900`; `after-hours-ui.js`; `after-hours/`; [owner decision](https://github.com/TDGOTT-K/NewFitLabGui/issues/66#issuecomment-6132802789) |

## README claims versus on-disk code

| README claim | Source evidence / interpretation limit |
| --- | --- |
| `README.md:86`: fighters/carrier fittings and abyssal system unsupported | Fighter tube/reserve/preflight/output UI exists (`fighter-ui.js:1–174`); abyssal library/edit/random/trial/save exists (`abyssal-library.js:1–46`; `abyssal-workbench.js:1–108`). These code paths contradict a blanket absence claim, but do not prove every engine capability or released build supports them. |
| `README.md:39`: four application languages | Settings and share export expose seven; website separately retains four (`app.js:891`; `share-image.js:91–98`; `i18n.js:1–45`; `website/language.js:1–42`). |
| `README.md:88`: automatic updates not configured | Update phase/control/install/backup/security source exists (`app-updates.js:2–36`; `desktop/update-runtime.cjs:5–32`; `desktop/update-controller.cjs:5–39`). Configuration/release validity was not read or tested; presence does not prove deployment readiness. Code-signing status is not resolved by this research. |
| `README.md:88`: incomplete combat timing, pursuit/collision/interception and external-source capacitor joint simulation | Battle/job/live-runtime code is present, while fitting scenarios retain explicit static-source boundaries (`agent_contract.py:70–78`; `sandbox_runtime.py:18–100`; `target-plane.js:14`). Treat the README as an older scope statement, not proof of any particular native rule's absence or completion. |

## Coverage and unresolved evidence

[The ledger](old-fitlab-source-coverage.md) accounts for all 99 root JavaScript files as an interaction owner, supporting/dependency code, dormant code or owner-dropped feature. Chapters also cover backend/desktop/static agent registries and independent public visual surfaces. Generated catalog/vendor entries and internal build/QA/export scripts are dependencies/tooling, not additional screen flows. No claim is made to have audited every line of every generated asset, internal engine rule or development script.

Remaining evidence gaps have no assigned owner: verified target EngineSession/CLI/MCP mapping; dynamic loaded native registry/manifests; generated deployed sandbox equivalence; actual runtime availability and source-vs-released-version parity. The modified old checkout is an explicit provenance limitation, addressed by file fingerprints. None of these gaps silently drops a feature. Implementation comparisons and separate difference issues are follow-up work outside #66.
