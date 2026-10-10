# NewFitLabGui

EVE FitLab desktop UI for the NewFitlab engine. Svelte 5, TypeScript, Vite and Electron.
The header, fitting library (tree, rows and light theme), workbench title/editing actions
and status footer are implemented; other regions
are explicit pending entries in the visual manifest and are delivered through GitHub issues.
The engine adapter is currently a mock.

The library uses the fixed non-personal `reference/fixture.json` examples and a local
display-only snapshot of public ship names and categories in `src/lib/library/catalog.json`.
It supports category expansion/filtering, tag filtering, search and keyboard selection.
Expansion preferences use a separate `fitlab.examples.*` key; personal saves are never read
or written. Selecting an example opens the workbench title and footer. Name, tags and notes
support editing, undo/redo and local draft saving under `newfitlab.gui.fixture-drafts.v1`.
Drafts survive reloads but never replace the frozen library example or write legacy saves.
Browser, slots and inspector remain explicit pending panels with component extension points;
pilot/loadout selection, export and scenario controls explain that they are not connected.
Valuations remain unavailable until an engine catalog/client is connected. The
reference Rifter icon is bundled from the public EVE image service for deterministic rows.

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

References use `reference/fixture.json`, not personal saves. Start
`python tools/reference-server.py`, then `npm run capture-reference`. The reference source
defaults to `D:/AI/GPT6/EVE-FitLab`; override `FITLAB_OLD_ROOT` if necessary.
Reference generation is a deliberate operator action, never a CI repair.
`npm run test:visual` compares implemented regions against committed old screenshots;
pending regions are listed as skipped, not counted as completed work.
The inspector reference currently shows unavailable calculations: it validates layout only,
not the normal numeric result state. Add a successful fixed engine fixture before accepting
that region's normal resource/stat display. The legacy source is never a production API.

CI runs on the dedicated Windows runner tagged `newfitlabgui`. Only owner-originated
events from this private repository may execute on the operator's computer.
