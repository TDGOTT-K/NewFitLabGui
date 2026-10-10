# NewFitLabGui

EVE FitLab desktop UI for the NewFitlab engine. Svelte 5, TypeScript, Vite and Electron.
The header, fitting library (tree, rows and light theme), workbench title/editing actions,
equipment browser and status footer are implemented; other regions
are explicit pending entries in the visual manifest and are delivered through GitHub issues.
The engine adapter is currently a mock.

The library uses the fixed non-personal `reference/fixture.json` examples and a local
display-only snapshot of public ship names and categories in `src/lib/library/catalog.json`.
It supports category expansion/filtering, tag filtering, search and keyboard selection.
Expansion preferences use a separate `fitlab.examples.*` key; personal saves are never read
or written. Selecting an example opens the workbench title and footer. Name, tags and notes
support editing, undo/redo and local draft saving under `newfitlab.gui.fixture-drafts.v1`.
Drafts survive reloads but never replace the frozen library example or write legacy saves.
Slots and inspector remain explicit pending panels with component extension points;
pilot/loadout selection, export and scenario controls explain that they are not connected.
Valuations remain unavailable until an engine catalog/client is connected. The
reference Rifter icon is bundled from the public EVE image service for deterministic rows.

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
mutates a fit or pretends to succeed. Compatibility, skill requirements and abyssal catalogs
show explicit unavailable notices. These intents are not saved in metadata drafts.
`src/lib/catalog/adapter.ts` isolates the normalized UI catalog from NewFitlab #316's
`catalog.search`, `catalog.type` and `catalog.charges` methods. The Host payload schema is
not yet published; an explicit codec/transport must be supplied when it lands. No speculative
wire format or legacy session/output fields are used. The fixed example catalog is gated by
`import.meta.env.DEV` and excluded from the production renderer bundle. Packaged Electron
builds explicitly show the catalog unavailable until a real catalog client is connected;
they never fall back to the display fixture or present mock results as live calculations.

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
