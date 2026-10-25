# GUI artifact retention

`tools/retention/Invoke-GuiArtifactRetention.ps1` is a hook for the existing
`cleanup_diagnostics` pass, not a scheduler. Deploy a versioned, byte-hash-verified
copy with `Clear-AoArchivedScreenshots.ps1` beside it. Never overwrite a prior
deployment, evidence package, restore index or original disk-audit script.

Invoke using `&` in the parent's **same PowerShell thread**, under
`Global\AO-NewFitlab-ArtifactRetention-v1`. Named mutex acquisition is reentrant
in that thread. A child process under a parent-held lock refuses; there is no
skip-lock option. Pass the remaining shared `RemainingSeconds` (normally90),
`RemainingScanEntries`, `RemainingReadBytes`, `RemainingDeleteFiles` and
`RemainingDeleteBytes`. The hook charges its own probes and passes only the
remainder. Zero budgets return without probing. Consume the returned
`newfitlab-gui-retention-pass-v1` counters; host-stream messages are diagnostics,
not additional results. Do not grant a fresh8GiB allowance to each component.

The trigger is D free below15GiB, with a30GiB target checked during deletion.
No eligible candidates is a valid result; it never widens scope to reach the
target. Storage preflight in the existing screenshot-pack CLI pauses only that
D write below5GiB (or without its required payload/reserve), then resumes when
space returns. It does not block unrelated source work. E is only reproducible
scratch or a non-unique copy: shared AO root at most40GiB and free space at
least50GiB, including planned output. Measurement, links or IO failures stop
the affected write; there is no silent D fallback.
Windows capacity measurement uses directory-enumerated size metadata, not a
separate stat call per shared-root file. It retains the10-second and200000-entry
bounds; an incomplete measurement or owned query timeout refuses the write.

## Eligible scope and protection

The initial deployed allowlist contains only worker47's completed PR123/125/127
evidence roots named explicitly in both PowerShell scripts. No recursive Temp
or workspace discovery, source/user-save/reference/Host/cache deletion occurs.
The121-entry prior refusal list is hash-pinned, and the old nettrace class is
excluded. A newly discovered directory is never implicit permission to delete.

Every mutation requires the existing AO liveness/reference contract, terminated
owner, no workspace process, merged PR/head, ignored and untracked evidence,
bound inventory hashes, no reparse/traversal/ADS paths and at least24-hour-old
originals. Python/GitHub/Git/CIM queries have remaining-deadline timeouts; only
their exact owned diagnostic PID may be stopped. A timeout/refusal authorizes
nothing. Do not inspect or modify another project's checkout or sessions.

Archive verification checks compressed bytes/SHA, exact member union and each
decoded member's bytes/SHA. Content aliases must match both bytes and SHA.
Hold archives against changes, source/parent handles against substitution, and
the source handle through hashing and deletion. The restore mapping is appended
and `Flush(true)` completes **before** marking that held source handle deleted.
No force/ACL change, path-unlink fallback or deletion of uncovered originals,
archives or indexes is permitted. Torn/duplicate/invalid indexes fail closed;
existing records are never rewritten to resume. Restore uses `CreateNew`,
verifies readback, retains matching originals and refuses conflicting targets.

An incremental pass completes one archive at a time and durably appends its
binding/hash cursor only after its candidates are handled. A budget stop within
an archive leaves that cursor unchanged; the next pass skips already-indexed
absent files and resumes. Thus90-second passes do not repeat a762-pack sweep.
Independently audited complete roots receive an immutable
`artifact-retention.v1.json`; future heartbeats skip those roots, including
intentional subsequent restorations, rather than deleting restored evidence.

## Registration and verification

The existing pack producer writes `artifact-registration.v1.json` at production:
run/task/head, TTL, reproducibility, protected references and exact archive/member
restore mappings. This is **not** terminal eligibility: it remains protected
until successful terminal binding and independent evidence verification. Metadata
does not authorize cleanup of unrecognized capture formats or active/referenced
runs. Do not treat a schema field or filename as evidence of success.

`Test-ArchivedScreenshots.ps1` uses isolated synthetic fixtures to cover resume,
same-byte restoration, no-overwrite, changed/unique/busy sources, long paths,
links, torn indexes, mutual exclusion, exact/zero budgets, query timeout, cursor
progress and the mid-loop30GiB stop. `audit-archived-screenshots.cjs` independently
checks the actual fixed runs using the official pack verifier, all missing/index
bindings, protected originals and real private-path restores. It creates small
new proofs only, never removes or overwrites evidence. Keep local/deployed test,
deployment verification and actual existing-heartbeat observation distinct.
Link-rejection fixtures use small isolated reliable-D proofs, never the shared
E scratch scanned by other producers. E source mirrors explicitly set
`GUI_RETENTION_PROOF_PARENT`; this is not an IO-failure fallback. New test links
are removed in `finally` without traversing/deleting targets; proofs and creator
PID/actual exit records remain. This lifecycle does not authorize retrying any
historical link removal refused by the platform.

Product CI, screenshots, group declarations, lossless algorithm/parameters,
60-second packaging budget, pins, references and pixel tolerances are unchanged.
