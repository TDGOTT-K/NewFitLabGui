# Old FitLab: characters and implant/booster plans

See [scope/provenance](old-fitlab-interactions.md). Citations are old source paths and inclusive line ranges. Layers: UI = presentation/input; service = local persistence/network host; engine = authoritative analysis. No behavior here is a proposed new-GUI design.

## Characters (characters)

### Enter, select, create and leave

1. Characters navigation loads roster; while loading show the reading state, then select the imported identity from hash, restore a session draft, or select the first character. Authorization failure is displayed from `authError`; late loads are guarded. The roster combines builtin no-skills/all-V, optional externally configured snapshots and locally saved characters. External-source reading is a code capability, not something used in this research (`character-manager.js:169–172`; `server.py:51–66`). Layers: UI/service.
2. Click roster row → clone selected character into editor. Changing selection/new/copy/return while dirty asks whether to discard; refusal stays in current editor. Edits cache a sessionStorage draft rather than saving immediately. Builtin/external/official snapshots are read-only; copy makes a custom editable character, strips official snapshot identity, and allocates a unique copy name (`character-manager.js:31–42`, `54–73`, `83–105`, `169`).
3. New custom character starts with no skills; the presets create comparison characters at levels I–IV or all skills at V. Rename uses inline focused/select-all input; Enter/blur commits, Escape cancels. Copy/preset/new remain drafts until Save. Delete only applies to locally saved identities, asks confirmation, then calls `character/delete`; failure leaves status feedback (`character-manager.js:54–73`).
4. Roster search matches names and narrows visible rows; folders expand/collapse and support context actions new/copy/paste/rename/delete. Drag reorders pilots or assigns folders; builtin grouping is retained. Folder/order UI preferences persist under `fitlab-pilot-folders`; default ordering uses available skill points then ID, and shared change events refresh other selectors. This metadata is distinct from character save (`character-manager.js:83–105`; `pilot-folders.js:1–35`).

### Skills, save and clipboard

1. Select a skill category; search matches skills and overrides the learned-only filter. Click level 0–V: clicking the already selected level resets to zero. Prerequisite completion traverses declared prerequisites recursively, raising prerequisite levels; read-only characters cannot be changed. Each edit marks unsaved and updates local session draft and skill-point display (`character-manager.js:107–125`; `character-skill-levels.js:1–14`).
2. Hover/focus a skill → cached asynchronous native modifier detail, with loading/error state; displayed scaling follows the returned/declarative modifier data. Pointer-out/focus-out, scroll, blur and hash change close it (`skill-hover.js:1–34`).
3. Save validates name (1–80 characters), skill list (≤2000, unique valid IDs, levels 0–5), and revision. Service refuses writes to nonexistent/builtin/external identities or official EVE characters; official characters must reauthorize or be copied. Stored custom skills omit level zero. Success replaces roster entry, clears dirty state and updates session draft; failure remains visible. Discard returns to saved content or removes unsaved draft (`character-manager.js:128–139`; `server.py:70–83`).
4. Copy/Paste uses the character clipboard format and version. Paste rejects malformed JSON, oversized/duplicate/unknown skill entries or invalid levels, creates a uniquely named custom copy, and saves the new entry. It does not replace the source official character (`character-manager.js:144–167`).
5. SP initially displays `—` until response; custom levels use native minimum accumulated trained SP, excluding training progress/unallocated SP. Official snapshots preserve ESI total SP, separate unallocated SP and source timestamp, even when per-skill sum differs. Missing/incomplete result remains unavailable; category subtotals require available values (`skill-points.js:2–31`). Layers: UI/engine/service.

### Avatar and official skill import

1. Avatar button → builtin glyph grid, reset or upload. Upload rejects >10 MB, crops centered square and produces 256px PNG; local storage errors are shown. Selection writes a browser-only preference and broadcasts refresh. Custom PNG/builtin preference takes priority over official image-service portrait; saving an unsaved character migrates its draft-name preference to saved ID (`pilot-avatar-editor.js:1–16`; `pilot-portrait.js:14–36`).
2. Login/refresh first asks the dirty-editor guard, calls `eve/login`, then navigates to official authorization. Cancellation is returned as an authorization error; successful callback navigates to Characters with imported ID (`character-manager.js:128–137`, `171`; `server.py:405–409`, `270–288`). Layers: UI/service, not engine authentication.
3. The source requests only the skills scope using PKCE and a ten-minute one-shot state bound to the initiating browser cookie. Callback rejects expired/mismatched/consumed state, canceled authorization, missing code, wrong scope or invalid character ID; verifies identity with issuer, fetches ≤4 MB skills, then calls native `character_skill_snapshot`. Only validated skill snapshot/provenance is saved with revision increment; code does not persist access/refresh tokens. Failed network/native/local storage returns sanitized feedback; cookie is cleared (`eve_sso.py:5–56`; `server.py:270–288`, `467–484`). No authorization/state file was opened for this research.

## Fitting pilot picker

1. Click fitting pilot badge → popover, async roster loading, search and shared folder tree. Row selection clones skills and character identity/name into fit; later roster edits do not silently rewrite this fit snapshot. Read errors stay in picker; folders/order use shared browser preferences (`pilot-picker.js:1–45`; `app.js:507`).
2. Menus expose roster grouping/reordering; Escape, outside click and hash change cancel. Selection/keyboard close restores trigger focus; loading and unavailable SP remain visible (`pilot-picker.js:11–45`; `pilot-folders.js:1–35`; `skill-points.js:6–25`).

## Saved implant/booster plan workspace

### Entry, library and draft lifecycle

1. Characters workspace switches between skills and plans; fitting plan picker → Manage opens the same plan workspace with Return/Apply controls. Load plan/layout/roster asynchronously; restore session draft; empty workspace has Create New Plan. New creates an unsaved plan in selected folder. Installing an item without a plan first creates a draft (`character-manager.js:14–29`; `loadout-manager.js:16–54`, `153–165`, `235–243`). Layers: UI/service.
2. Library search filters names/items; searching disables drag sorting. Click saved plan selects its clone after dirty-discard confirmation; expanded folders, collapsed-library state and session draft are cached separately. Rename heading/button → focused/select-all max80 input; Enter/blur commits nonempty trimmed value, Escape cancels and returns focus (`loadout-manager.js:55–101`, `145–165`, `222–243`).
3. Save sends `loadout-plan`, writes saved revision into draft/list, clears dirty and notifies pickers. Busy makes editing region inert and disables save/actions; errors restore controls and display status. Apply to fitting passes cloned snapshot plus `customized` marker and navigates back, **without requiring library save** (`loadout-manager.js:157–164`, `222–243`; `app.js:598–610`).
4. More actions: text/image share; Save As New creates unique copy and saves; Restore Saved / Discard Unsaved asks confirmation; Delete checks revision and confirms that snapshots already in fits remain. Delete removes only plan record, not installed snapshots. Plan-row context menu also has copy/paste and library actions (`loadout-manager.js:77–101`, `122–143`, `229–234`; `server.py:427–433`).

### Folders and library drag

1. Blank-space / folder context menu (also ContextMenu or Shift+F10) → New Group, New Plan, child group, Rename or Dissolve. Inline group input max40 receives focus/select; Enter/blur commits, Escape cancels. Reject slash, reserved ungrouped name, duplicates, >16 levels. Rename rewrites descendant paths/order and affected plans in one layout commit (`loadout-manager.js:102–121`).
2. Dissolve asks confirmation; children/plans move up one level. Name collision at parent rejects the change; this is not recursive plan deletion (`loadout-manager.js:114–117`).
3. Hold left pointer ≥200ms → movable row, progress cursor after120ms. Drag above/below row reorders; folder center held650ms enters/expands folder; blank space moves to root. Edge scrolling, target marker and inside highlight show intent. Cannot move to self/descendant, missing target, duplicate group, >16-level or >1000-character path. Escape/right button cancels and suppresses accidental context menu. Drop calls validated layout commit; errors display without applying (`plan-library-tree.js:9–79`; `loadout-manager.js:89–101`).

### Implant and booster slots/browser

1. Browser tabs choose implants/boosters. Select slot filters the browser; clearing filter returns all. Each kind/slot view remembers query, expansion and scroll in memory. Query matches localized/original names, benefit paths/labels and aliases. Search expands matching branches; empty view says no matching items (`plan-browser.js:8–59`).
2. **Single click** browser row installs/replaces its declared matching slot; Enter uses button activation. Right-click/keyboard context menu adds Details and matching-slot install. Browser drag copies to matching implant/booster slot; installed drag back to browser removes. Wrong slot is rejected; selected slot gives matching filter. Removal and replacement mark draft dirty, not saved (`plan-browser.js:49–57`; `loadout-manager.js:30–54`, `205–219`).
3. Complete unambiguous six-piece Alpha–Omega sets in slots1–6 offer Install Entire Set (replace differences) or Fill Empty Only (never replaces). Disabled if no changes; tooltip enumerates each affected slot. Partial/ambiguous sets are not offered for bulk install (`implant-sets.js:1–14`; `plan-browser.js:19`, `31–50`; `loadout-manager.js:41–46`).
4. Booster side-effect chips toggle selected effects independently. Random Take Once, global or per-booster, calls engine `booster-plan/roll`; returned doses choose side effects and retain receipt even if pilot prerequisites fail. This is simulated, not actual consumption. Pilot selector clones calculation skills; it does not authorize account access (`loadout-manager.js:158–176`, `205–219`).
5. After edits, query after150ms with token guard. Show querying, complete/prerequisite failed/partial, native probabilities and durations, or `—`/analysis unavailable. Floating benefit list groups only same-condition contributions; partial/unavailable rows carry reasons, source item names and whether side effect/set/pilot correction applies. No summary is invented (`loadout-manager.js:179–203`; `plan-affixes.js:3–26`). Layers: UI/engine.
6. Receipt annotation distinguishes current-native-plan match from historical receipt preserved after edits. Verify calls `booster-plan/verify` and reports replay consistency, explicitly not current fit admission (`loadout-manager.js:195–202`).
7. Floating orb click expands/collapses; drag requires6px, clamps viewport; resize eight edges/corners, keyboard SE handle10px; reset restores330px/default height. Escape cancels drag/resize or collapses/restores orb focus; pointer cancel/right-click rolls back active move. Position/size/expanded persist in `fitlab-plan-affix-float`. Workspace splitters pointer/arrow10px (Shift30), double-click defaults260×205, persist `fitlab-plan-workspace-size` (`plan-affix-float.js:1–56`; `plan-resize.js:1–25`).

## Quick plan picker and dormant implant dialog

Fitting plan button → searchable saved-plan picker, including Clear and Manage. The old fitting retains a snapshot and distinguishes saved plan updates/customization (`loadout-manager.js:246–265`; `app.js:598–610`). The active quick-picker function declares loading, read failure, saved rows, name+folder filtering, connected-menu late-success guard and native auto-popover dismissal. It declares no explicit empty/no-match message, hashchange handler or focus restoration; these stronger interaction claims require browser/native verification.

Issue260's independent main-based restoration reads only strict GUI basic records,
then closes before Manage or the existing complete-candidate EngineClient apply
path. Opening/searching/dismissing never selects or overwrites the retained plan
editor draft or writes the saved library. Clear submits an empty basic candidate
through the same admission/evaluation protections, not a direct fitting reset.
An optional owner abort signal releases only this queued action on route/unmount;
late metadata/evaluation cannot commit, and unrelated queued work remains usable.
An unreadable/changed library blocks a saved-row action without replacing the fit.
No saved-plan identity/customized/update association is inferred from item arrays
(issue261); saved-row radios remain unassociated, while No Plan reflects empty
implant/booster input only. List presentation is not engine admission.

**Compatibility boundary:** actual main has root-only records, with no folder field
or layout reader. Name search works; non-root folder-name search awaits integration
of issue240's separate GUI-owned layout contract/reader (preserved ca01c93).
Nothing from that unmerged branch is copied, and the strict basic-plan allowlist
is unchanged. This is not full folder-search support or completed issue260 scope.

`implant-editor.js:5–42` also exports an older standalone ten-slot modal: double-click/Enter install, matching-slot drag, drag-back unload, search and Apply/Cancel. It explicitly labels bonuses/skill validation as not connected. Current `app.js:1–47` imports the saved-plan manager instead; no current main-app caller was found. Inventory it as a dormant UI export, **not** the current plan interaction or an owner-approved removal.
