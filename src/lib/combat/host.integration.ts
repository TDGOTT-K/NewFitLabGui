import { expect, it } from 'vitest'
import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { HostCombatClient } from '../../../desktop/host-combat-client.cjs'
import { readReplay } from '../../../desktop/combat-replay.cjs'
import { input as decodeInput } from '../../../desktop/combat-contract.cjs'
import { _electron } from 'playwright'
import { cleanupActiveOwnedElectron, runOwnedElectron } from '../../../tests/helpers/owned-electron'
import { afterEach } from 'vitest'
import inputFixture from '../../../tests/fixtures/combat-replay-v1/rifter.request.json'
import lock from '../../../tools/host-artifact-lock.json'

const require = createRequire(import.meta.url)
const { HostTransport, hostOptions } = require('../../../desktop/host-transport.cjs')
const { verifyArtifact, verifyEnvironment } = require('../../../tools/verify-host-artifact.cjs')
afterEach(cleanupActiveOwnedElectron)

// Mandatory real acceptance, no skip/fallback/build/download or alternative Host pin.
it('pinned #24 Host C1: open, apply, step, export, read back and engine-verify a complete recording', async () => {
  await verifyArtifact(lock.root); verifyEnvironment(lock.root, process.env)
  const transport = new HostTransport(hostOptions()), client = new HostCombatClient(transport)
  const directory = mkdtempSync(join(tmpdir(), 'gui-combat-c1-acceptance-'))
  const path = join(directory, 'c1.nfreplay.jsonl.gz')
  // C1 recharge control is the upstream golden bare Rifter (ReplaySizeTests.cs calls this C1).
  // Explicit starting fractions use the upstream setup contract, not GUI calculations.
  const input = { ...decodeInput(inputFixture), durationSeconds: 3,
    setup: "setup.setFractions('r1',{shield:0.5,capacitor:0.5});" }
  let id: string | undefined
  try {
    const info = await transport.request('engine.info')
    expect(info).toMatchObject({ dataBuild: lock.dataBuild, dataSourceSha256: lock.dataSourceSha256 })
    const status = await client.open(input); id = status.sourceId
    expect(status).toMatchObject({ mode: 'live', tick: 0, revision: 0 })
    const manifest = client.manifest(id), initial = await client.frame(id, 0)
    expect(manifest.schemaVersion).toBe('combat-replay-v1')
    await client.apply(id, { owner: 'red', commands: [] })
    const result = await client.step(id, { ticks: 3, budgetMs: 10000 })
    expect(result).toMatchObject({ tick: 3, revision: 2, completed: true, stopReason: null })
    expect(result.frames).toHaveLength(3); expect(result.records).toHaveLength(3)
    expect(result.frames.at(-1)!.entities[0]!.hp![0]).toBeGreaterThan(initial!.entities[0]!.hp![0])
    expect(result.frames.at(-1)!.entities[0]!.cap!).toBeGreaterThan(initial!.entities[0]!.cap!)
    expect((await client.observe(id, 'red')).tick).toBe(3)
    await client.cancel(id)
    const exported = await client.export(id, path), before = readFileSync(path)
    expect(exported).toMatchObject({ ticks: 3, finalHash: result.frames.at(-1)!.hash, bytes: before.length })
    const replay = await readReplay(path)
    expect(replay.manifest).toEqual(manifest)
    for (const tick of [3, 0, 2, 1]) {
      expect(replay.frame(tick)).toEqual(await client.frame(id, tick))
      expect(replay.record(tick)).toEqual(await client.record(id, tick))
      expect(replay.entity('r1', tick)).toEqual(await client.entity(id, 'r1', tick))
    }
    expect(readFileSync(path)).toEqual(before)
    const verified = spawnSync(process.env.FITLAB_ENGINE_EXECUTABLE!,
      [process.env.FITLAB_ENGINE_DLL!, 'replay', 'verify', path], {
        cwd: lock.root, env: process.env, encoding: 'utf8', windowsHide: true, timeout: 15000,
      })
    expect(verified.error).toBeUndefined()
    expect(verified.status, verified.stdout + verified.stderr).toBe(0)
  } finally {
    if (id) await client.close(id).catch(() => {})
    transport.dispose()
    if (resolve(directory).startsWith(resolve(tmpdir()) + '\\') && directory.includes('gui-combat-c1-acceptance-')) rmSync(directory, { recursive: true })
  }
})

it('real sandboxed preload serves combat frames without renderer Node/process or filesystem paths', async () => {
  await verifyArtifact(lock.root); verifyEnvironment(lock.root, process.env)
  const directory = mkdtempSync(join(tmpdir(), 'gui-combat-electron-acceptance-'))
  const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined))
  delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_DEV_URL; delete env.FITLAB_MARKET_CONSENT
  env.FITLAB_GUI_DATA_ROOT = directory
  await runOwnedElectron(() => _electron.launch({ args: ['.'], env }), async app => {
    const page = await app.firstWindow()
    await page.waitForURL('**/dist/index.html'); await page.waitForLoadState('domcontentloaded')
    const result = await page.evaluate(async input => {
      const bridge = window.fitlabCombat!
      const opened = await bridge.open(input)
      if (!opened.ok) return { opened }
      const id = opened.result.sourceId
      try {
        return { opened, step: await bridge.step(id, { ticks: 2 }), record: await bridge.record(id, 1),
          frame: await bridge.frame(id, 2), manifest: await bridge.manifest(id),
          entity: await bridge.entity(id, 'r1', 2),
          node: typeof (globalThis as Record<string, unknown>).require,
          process: typeof (globalThis as Record<string, unknown>).process }
      } finally { await bridge.close(id) }
    }, decodeInput(inputFixture))
    expect(result.opened).toMatchObject({ ok: true, result: { mode: 'live', revision: 0 } })
    expect(result.step).toMatchObject({ ok: true, result: { tick: 2, revision: 1 } })
    expect(result.frame).toMatchObject({ ok: true, result: { tick: 2 } })
    expect(result.record).toMatchObject({ ok: true, result: { tick: 1 } })
    expect(result.entity).toMatchObject({ ok: true, result: { id: 'r1', typeId: 587 } })
    expect(result.node).toBe('undefined'); expect(result.process).toBe('undefined')
    expect(result.manifest).toMatchObject({ ok: true, result: { schemaVersion: 'combat-replay-v1' } })
  }, { afterExit: () => {
    if (resolve(directory).startsWith(resolve(tmpdir()) + '\\') && directory.includes('gui-combat-electron-acceptance-')) rmSync(directory, { recursive: true })
  } })
})
