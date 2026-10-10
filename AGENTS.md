# NewFitLabGui

Svelte 5 + TypeScript strict + Electron. Reproduce the frozen EVE FitLab UI at
`D:/AI/GPT6/EVE-FitLab`; that source and the user's saves are read-only.

- One GitHub issue, one branch, one PR. Include `Closes #N` in the PR description.
- Done means CI is green: `npm run ci` and `npm run test:visual`.
- Work only on the assigned region. Open separate issues for unrelated problems.
- Match computed styles and interactions, not an arbitrary subset of old CSS rules.
- All renderer colors use `src/styles/tokens.css`; no inline hex/rgb/hsl colors elsewhere.
- `reference/old-ui/` contains frozen screenshots from a fixed, non-personal fixture.
  Do not regenerate or change references to make a failing comparison pass.
- `tests/visual/regions.ts` lists implemented and pending regions. Set a region's
  `implemented` flag only in the PR that delivers it; add interaction tests where needed.
  Do not disable an implemented region, increase its tolerance, or mask its failures.
- Pixel difference limit is 2% at 1440x900 on Windows Chromium, dark and light themes.
- Use `reference/fixture.json` for deterministic examples; never access real saves in tests.
- `npm run capture-reference` requires the isolated old server:
  `python tools/reference-server.py`. Only the operator may intentionally refresh baselines.
- Use `EngineClient` for computation. UI must not implement EVE formulas.
  Missing/unavailable results remain unavailable; no invented zero values or prices.
- The mock is development-only. Never represent mock results as live engine calculations.
- Preserve old share formats EVF4/EVFL1/EVF2/EVF3; audit SSO and market code before porting.
  Never copy user accounts, OAuth tokens, secrets, saves, or private directories into Git.
- Keep dependencies pinned; changes to desktop security, CI or references need explicit issue scope.
- Electron renderer has no Node access; keep contextIsolation and sandbox enabled.
- No progress, receipt, handoff or status files. Explain changes and validation in the PR.
- GitHub outages: retry; after 30 minutes report locally with `ao report --stuck`.
- After CI passes, `ao report --done "PR #N ready"`; only the coordinator merges.
- Avoid whole-engine tests: this repository does not modify NewFitlab game rules.
