# NewFitLabGui #134 — integration candidate

This is a portable Windows x64 **candidate**, not the final accepted release.
Native Electron focus/preload, full visual and fullpack gates remain pending a
verified isolated desktop. Headless actual-Host checks do not satisfy those gates.
Do not run this visible entry on the user's desktop during automated validation.

## Deliberate manual startup

After extracting/moving the entire candidate directory, run from that directory:

```powershell
powershell -NoProfile -File .\Start-Candidate.ps1
```

Use the normal script policy; do not bypass execution policy or disable security.
The script verifies candidate payload hashes and the unchanged complete fixed Host
artifact before opening the production app. The launch account requires read and
execute access to this bundle and
`D:/AI/ar-gui/host-runtimes/newfitlab-fe828641`, and write access to this bundle's
`candidate-data` directory. No checkout, Node/npm installation or running dev
server is required. The external Host is intentionally not copied or replaced.
`candidate.manifest.json` binds the exact GUI head/tree, all payload hashes, pinned
Electron 44.3.0 archive checksum and Host fe828641 manifest/provenance. This is
integrity/provenance evidence, not code signing or completed native acceptance.

## Try the combined existing capabilities

1. Open Library → New fitting, search Rifter and choose it.
2. Select a built-in pilot or create a local manual profile under Settings →
   Characters, then choose it from the fitting's pilot button. No online account
   or personal/legacy save is required. Fittings retain their own skill snapshot.
3. Search and install equipment. Use the implant/booster plan button to create,
   save and apply a basic plan. The Host validates/evaluates the complete fitting.
4. Right-click equipment → Show info → Requirements for direct Host catalog
   prerequisites. These are not a training planner or a pilot eligibility claim.
5. Save, close and reopen. This candidate uses only its own `candidate-data`.
6. Export uses the existing EVF2 path. Implants, boosters and nonzero default skill
   levels are explicitly unsupported and rejected, never silently discarded.
   For a supported share variant, deliberately clear the plan and select a
   default-0 profile; retain the full original in the local library first.

Only currently pinned capabilities are available. Future skill-point methods and
combat are not part of this candidate. Mock/development results are not engine
output. Nothing here migrates accounts, OAuth tokens, saved fittings or old UI
data. Do not copy personal state into the candidate or its evidence bundle.
