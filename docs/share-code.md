# Share-code compatibility and audit

Issue #11 ports **portable input data**, not the frozen application's saved sessions.
The frozen source at `D:/AI/GPT6/EVE-FitLab` was inspected read-only:
`fit-image-code.js`, `fit-binary.js`, `compact-share.js`, `compact-share-frame.js`,
`share-fit-extension.js`, `module-state.js`, their share-code tests, and
`docs/engine-v2/compact-share-v4.md`. No legacy server, catalog or save store is a
production dependency. No SSO or market code is ported by this change.

## Imported formats

| Format | Text transport | Payload and integrity |
| --- | --- | --- |
| EVFL1 | `EVFL1:sha256:index:total:base64-fragment` | Gzip JSON, SHA-256 of compressed bytes; up to 16 parts |
| EVF2 | `EVFB:base64` with binary magic `EVF2` | Byte-aligned uint32 LEB128, strict UTF-8, packed rack/state, delta-grouped skills; raw or gzip, SHA-256; up to 16 parts |
| EVF3 | `EVFB:base64` with binary magic `EVF3` | JSON envelope containing an EVF2 base and portable extensions; raw or gzip, SHA-256; up to 16 parts |
| EVF4 | `EVF4:base64` | Numeric bitstream, shortest uint32 LEB128, strict UTF-8, exact finite doubles, zero alignment padding; raw or raw-DEFLATE; CRC32C, multipart SHA-256; up to 24 parts |

EVF2 and EVF3 do **not** use `EVF2:` / `EVF3:` text prefixes. Paste transport keys
via the creation form’s share-code action, separating parts with whitespace.

The Library scan button and the creation form’s image action open the same local
importer. Choose, drop or paste up to 24 images per batch (25 MiB and 50 million
pixels per image). The renderer uses jsQR locally and passes accumulated text
or binary parts to the same bounded reader. Add missing parts in later batches;
Reset clears the set. Closing retires the preview; it does not abort an in-flight
bitmap decode, Host call or issued storage write.

Image import requires an explicit local pilot, catalog validation and a returned
Host analysis with data. Issues are shown, not treated as proof of legality.
Unverified EVF4 bindings and unrepresentable fields still block evaluation.
Import as new fitting saves an independent personal record with the original
portable snapshot and separate recipient skills. Only the acknowledged row
enters the Library; the active workbench and its history are not replaced.

Parsing rejects incomplete/mixed/conflicting parts, checksum failures, wrong document
kinds, unknown versions/control bits, malformed UTF-8, integer overflow, unknown trailing
bytes, invalid enums/coordinates/references, duplicate slots/skills/plan slots, invalid
counts and non-finite numeric data. Identical duplicate parts and reversed order are
accepted. Decompression is bounded to 200,000 bytes; packet and per-field limits are
also enforced. The text entry/API has a 60,000-character aggregate limit.

Legacy EVF2 readers allowed non-shortest integers; this compatibility is retained for
EVF2 bases only. EVF4 rejects them. Unknown EVFL1/EVF3 JSON properties are not copied;
known portable properties are validated and explicitly projected. Checksums detect
transport damage, not authorship or trust.

## GUI model and engine boundary

`PortableFit` is the allowlist in `src/lib/share/types.ts`. Modules project to
`FitInput` rack/index/state/chargeTypeId (mid → med, subsystem → sub); drones
project to ordered indexed counts/active requests, cargo to ordered quantity stacks,
and legacy skill overrides to a default-zero skill profile, including explicit zero
levels. An import has a new GUI-only identity and its own immutable equipment snapshot.
Name, tags and notes can be edited. Undo/redo restores the whole import and identity.

The snapshot preserves empty-slot coordinates, unspecified states, absent versus empty
cargo/crystals, zero loaded charges, mutation attributes without display rounding,
custom module names, crystal damage/references, fighter null positions/ability choices,
item-plan slots/booster side effects, legacy embedded pilot skills and numeric options.
No native fit ID, session ID, library link, revision, fit hash, receipt, local inventory
identity, saved scenario, OAuth credential or account object is imported. EVF3's native
`sourceBinding` object is not copied or used as a new Host admission mechanism.

EVF4's opaque **wire fingerprint** is retained as provenance only. The frozen encoder
hashes its source tuple; the new Host does not declare that tuple or a migration service.
Consequently, the GUI **does not claim a match**: it previews/imports the portable data
with an explicit unverified-rule warning and never evaluates its incomplete projection.
It does not fetch `/api/share-source`, reconstruct legacy revision state, or silently
accept the fingerprint as native engine validation.

Likewise, mutations, loaded-charge counts, crystals, fighters, side effects, embedded
plan pilots and numeric options cannot currently be expressed by `fit-eval-v1`; their
presence blocks evaluation. A nonempty module with unspecified state or an empty slot
with ammunition also blocks evaluation. The presentation-only `online` placeholder
for unspecified module state never reaches evaluation; the portable state remains null.
Basic legacy inputs with explicit states may be sent through `EngineClient`; type identity,
compatibility and game legality belong to the Host, not this structural decoder or UI.
No formula or catalog guess is used. No calculation result is invented.

Equipment snapshots remain read-only. Browser imports and the ordinary ephemeral import
action retain the in-memory boundary. Desktop also offers **Import as personal fit**:
Electron main atomically saves the full portable snapshot alongside its complete
`fit-eval-v1` projection and metadata, never into the fixture metadata key or legacy saves.
All extension fields survive reopening; persistence does not authorize evaluation of an
unverified EVF4 binding or unsupported input. Personal imports can edit metadata, duplicate
and delete, but cannot edit the equipment snapshot. No lossy field stripping or state
clamping is performed to make an import evaluable.

## Explicit export support

The export dialog generates **EVF2 only**, with `EVFB:` transport and the EVF2 binary
magic. It exports name, notes, tags, pilot display name, explicit skill overrides,
basic slots (including empty positions), module states/ammunition, drones and ordered
cargo stacks. It uses uncompressed frames, SHA-256 and at most 16 × 600-byte parts.
Select the output text and copy it using the browser's normal text controls; no clipboard
permission is required. Text may contain the displayed name/notes/pilot name and skills;
the dialog states what will be exported.

EVF2 export refuses rule fingerprints, plans/implants/boosters, nonzero default skill
levels, loaded counts, mutations, custom module names, crystals, fighters, numeric options,
undeclared cargo and stale imported equipment projections. There is no automatic format
fallback or silent downgrade. EVF4 export is unavailable until the new engine declares
a supported portable source-binding contract. EVF3/EVFL1 export is not offered.

## Fixture evidence

`src/lib/share/fixtures.json` contains immutable golden codes emitted by the audited
frozen encoders from `reference/fixture.json` plus synthetic public-ID examples. The
synthetic rule tuple uses `synthetic-share-test`/`synthetic-rule`, not a real source.
The EVF3 exclusion sentinel is synthetic, not personal fit data. Vitest reads these
codes without importing the old application and covers all four formats, extended fields,
multipart integrity, every raw-payload prefix truncation, malformed inputs, limits and
explicit export/refusal. Playwright exercises preview invalidation, import, engine blocking,
undo/redo, metadata editing, duplicate inventories, isolation, focus/Escape and light theme.
No screenshot baseline or implemented-region tolerance is changed.
