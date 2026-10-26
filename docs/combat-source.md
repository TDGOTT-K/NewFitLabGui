# Combat data source

Issue #26 adds transport/data infrastructure only. The sandbox remains its labelled
GUI demo; scene rendering, controls, commands and debug UI belong to #27–#30.
Nothing automatically opens a session, reads a file or replaces unavailable results.

`desktop/host-combat-client.cjs` runs only in Electron main and shares the existing
`HostTransport` process with fit/catalog operations. `src/lib/combat/types.ts` is the
typed IPC and renderer data contract. Source reads are identical for live sessions
and replay files: manifest, frame/record by tick, and entity metadata by ID/tick.
Spawned metadata is indexed chronologically, including entities born and gone within
one tick, so random seeking does not depend on which frames were displayed before.
Tick zero's record is explicitly null; absent data is never a fabricated frame/value.

## Wire and operation ownership

The upstream source is NewFitlab `17300619c10d9f53338b0b96af13cadc2a3187b8`,
`ReplayContract.cs`, `ScenarioRpc.cs` and ARCHITECTURE §8.2. The eight golden files
under `tests/fixtures/combat-replay-v1/` are unmodified upstream Git blobs; their
provenance contains SHA-256 hashes, asserted by tests. This source/fixture identity
is not a Host-runtime pin or permission to upgrade one.

| Host method | Main ownership |
| --- | --- |
| `scenario.open` | Validated scenario JSON; new opaque renderer source ID |
| `scenario.step`, `scenario.apply` | Fresh UUID and current expectedRevision per new intent |
| `scenario.observe` | Owner's Host observation; never derived from omniscient frames |
| `scenario.frames` | Missing history and records, fetched in bounded tick pages |
| `scenario.cancel` | Tick-boundary cancellation; does not fabricate a result |
| `scenario.export` | Destination selected by Electron native save dialog |
| `scenario.close` | Host close lifecycle, also requested when the owning renderer closes |

Only step/apply accept opId/revision on the Host wire. Main owns them; callers cannot
override them. On timeout, bounded retries use the **same complete request** and
opId (with new transport correlation IDs). A busy response during that retry keeps
the same unresolved operation. After the automatic retry bound, `status.pending`
and `retry()` retain its identity; another intent is blocked until resolved or closed.
Late original replies are consumed once; unknown/duplicate IDs still retire the stream.
Other transport failures keep the existing fail-closed/no-restart behavior. Open is
not retried because the Host contract does not make it idempotent.

Revision mismatch updates revision/tick and recovers history, then reports the rejection
without replaying the stale intent. `completed:false` preserves all returned ticks;
it does not automatically step again. `RECORD_BUDGET` stops new mutations while retaining
reads, observe, export and close. A too-large apply rejection does not exhaust remaining
capacity or advance revision. Budget counters come exclusively from Host, not UI estimates.

## Replay and security boundary

`desktop/combat-replay.cjs` streams gzip JSONL read-only. It requires header, tick zero,
consecutive ticks/records, scheduled checkpoints and a consistent footer; validates
finite coordinates, entity lifecycle, event sequence and frame timestamps; and rejects
malformed/truncated streams. It never executes setup, code bundles, recorded commands or
Memory. Parsing is **not engine re-simulation or authenticity verification**. The real
acceptance test separately invokes `ne replay verify` on its synthetic C1 export.

The reader's application resource ceilings are 1 GiB decompressed/compressed input and
32 MiB per JSONL line (not game-rule or recording-budget changes). Input JSON nesting is
bounded to 64. Integers exposed through the JavaScript contract, including seeds, must
be safe integers; an unrepresentable uint64 seed is rejected rather than rounded.
Files exceeding limits fail explicitly; no sampling/truncation is used.

IPC exposes fixed operations only, validates shapes, checks the trusted main frame and
source ownership, and limits each window to eight sources with one opening at a time.
The renderer cannot supply file paths, process configuration or arbitrary IPC/RPC methods.
Only native selection permits opening/exporting a file. Faults carry fixed safe messages
and allowlisted revision/budget numbers, never stderr, paths or arbitrary Host diagnostics.
Electron's sandbox, context isolation, Node prohibition and existing security policy remain
unchanged. No legacy/personal saves are used in tests; Electron uses isolated temporary
GUI data and replay paths.
Accepted Host work, including exports and close requests, participates in the existing
quit-drain protocol before the shared engine is disposed. This does not bypass renderer
close consent or turn a failed export into a successful write.

The DEV mock is opt-in, has mode `mock` and a `DEV MOCK — not engine output` label. It
provides no engine frames or numbers and is guarded by `import.meta.env.DEV`; there is
no production fallback. Mock output must never be relabelled as live engine output.

## Verification

`npm test` includes fixture-driven retry/revision/gap/budget tests, parser/lifecycle
corruption tests, IPC ownership/dialog/redaction tests and renderer source/mock tests.
`npm run test:host` also includes mandatory combat tests: the reviewed persistent #24
artifact must serve combat-replay-v1, open the golden bare-Rifter C1 recharge control,
apply, step, export, read back all frames/records, engine-verify, close, and serve the
real sandboxed preload. A pre-combat Host fails; tests never skip or select another pin.
Any required artifact/pin/CI upgrade needs its own explicit scope and review.
