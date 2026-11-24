# Basic plan-library clipboard

Copy/Paste is explicit, library-scoped, and uses `text/plain` JSON with
`format: "fitlab-loadout"` and a `plan` object. The original saved records and
installed fitting stay intact. Paste allocates a fresh GUI identity and a unique
canonical ` · 副本` name, with an unsaved baseline. Saved-row Copy exports that
saved row. Copy on the focused library exports the current draft. The saved-row
menu also offers Paste, and the library Paste button works for an empty library.

Supported content is a name and `implants`/`boosters` arrays of exact
`{typeId, slot}` records. Empty plans need no catalog. Every nonempty import
requires available engine-backed kind/slot metadata from the current catalog
adapter. Unknown/mismatched metadata leaves the original draft unchanged.
Only the existing basic ID-array model is admitted; this is not effect,
calculation, prerequisite, receipt, or fitting-admission evidence.

Legacy `id`, `revision`, and `updatedAt` are validated and intentionally retired
as source-record identity, revision, and timestamp. Empty/absent `folder` is
supported; nonempty placement and unknown content fields remain unavailable.
No folder, pilot, receipt, or advanced content is silently projected away.

In particular, **any** `enabledSideEffects` field, including `[]`, is unavailable.
There is no contract evidence that an explicit old empty selection equals
omission in the basic ID-array model. The public old saved-booster serializer
(`loadout_plans.py:33–36`) writes this field, and the old clipboard importer
(`loadout-manager.js:236`) expects it. Therefore historical saved booster
records are not supported, and basic GUI booster exports are not claimed to be
accepted by that old importer. Empty and representable implant-only old plans
remain interoperable. No empty effect marker is invented on export.

Input/textarea/contenteditable editing, hidden/inert/closed workspaces, unrelated
dialogs, busy owners, and canceled consent are not intercepted. The fitting
library inside its own open dialog is allowed; a separate confirmation is not.
Late permission/metadata responses cannot replace a changed or retired draft.
Clipboard API failures are reported without internal diagnostics or fallback
clipboard access. There is no automatic startup clipboard read or write.

The tests cover synthetic clipboard events, a sandboxed Electron keyboard
round-trip with public fixture text, and slot admission using the pinned Host.
