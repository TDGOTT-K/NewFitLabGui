const { createReadStream } = require('node:fs')
const { lstat } = require('node:fs/promises')
const { createGunzip } = require('node:zlib')
const { isDeepStrictEqual } = require('node:util')
const { HostError } = require('./host-transport.cjs')
const c = require('./combat-contract.cjs')

function freeze(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value) }
  return value
}
/** Chronological ingestion, random-access reads. No simulation, source execution or file writes. */
class ReplayStore {
  constructor(manifest) {
    this.manifest = freeze(structuredClone(c.manifest(manifest)))
    this.frames = []; this.records = []; this.entities = new Map(); this.present = new Set(); this.recalled = new Set()
    this.sequence = -1
    for (const info of this.manifest.entities) {
      this.entities.set(info.id, { tick: 0, info }); this.present.add(info.id)
    }
  }
  append(frame, record) {
    c.frame(frame)
    const tick = this.frames.length
    if (frame.tick !== tick || frame.timeUs !== tick * this.manifest.tickUs ||
      (tick === 0 ? record !== null : c.record(record).tick !== tick)) c.invalid()
    // Validate before committing: a bad range must not corrupt the entity index.
    const entities = new Map(this.entities), present = new Set(this.present), recalled = new Set(this.recalled)
    let sequence = this.sequence
    for (const event of frame.events) {
      if (event.seq <= sequence || event.timeUs > frame.timeUs ||
        event.timeUs < (tick === 0 ? 0 : frame.timeUs - this.manifest.tickUs + 1)) c.invalid()
      sequence = event.seq
      if (event.kind === 'spawned') {
        const previous = entities.get(event.entity.id)
        if (previous && (previous.info.kind !== 'drone' || !recalled.delete(event.entity.id) ||
          !isDeepStrictEqual(previous.info, event.entity))) c.invalid()
        if (present.has(event.entity.id)) c.invalid()
        present.add(event.entity.id)
        if (!previous) entities.set(event.entity.id, { tick, info: freeze(structuredClone(event.entity)) })
      } else if (event.kind === 'despawned') {
        if (!present.delete(event.entityId) || entities.get(event.entityId)?.info.kind === 'ship') c.invalid()
        if (event.reason === 'recalled' || event.reason === 'docked') recalled.add(event.entityId)
      }
    }
    if (frame.entities.length !== present.size || frame.entities.some(e => !present.has(e.id))) c.invalid()
    this.entities = entities; this.present = present; this.recalled = recalled; this.sequence = sequence
    this.frames.push(freeze(structuredClone(frame))); this.records.push(freeze(structuredClone(record)))
  }
  frame(tick) { c.integer(tick); return this.frames[tick] ?? null }
  record(tick) { c.integer(tick); return this.records[tick] ?? null }
  entity(id, tick) {
    c.string(id); c.integer(tick)
    if (!this.frame(tick)) return null
    const entry = this.entities.get(id)
    return entry && entry.tick <= tick ? entry.info : null
  }
  get tick() { return this.frames.length - 1 }
}

/** Bounded streaming gzip JSONL parser; never loads or executes recorded scripts/setup. */
async function readReplay(path, { maxBytes = 1024 * 1024 * 1024, maxLineBytes = 32 * 1024 * 1024 } = {}) {
  if (typeof path !== 'string' || !path.endsWith('.nfreplay.jsonl.gz')) c.invalid()
  const stat = await lstat(path)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > maxBytes) c.invalid()
  const input = createReadStream(path), gzip = createGunzip(), decoder = new TextDecoder('utf-8', { fatal: true })
  const onInputError = error => gzip.destroy(error)
  input.on('error', onInputError); input.pipe(gzip)
  let buffer = '', bytes = 0, store, footer, duration, checkpoint = false
  function line(text) {
    if (!text || Buffer.byteLength(text, 'utf8') > maxLineBytes) c.invalid()
    const row = c.object(JSON.parse(text))
    c.json(row)
    if (footer) c.invalid()
    if (!store) {
      if (row.type !== 'header') c.invalid()
      c.object(row.ruleSet); c.input(row.input); c.object(row.bundles)
      duration = row.input.durationSeconds
      c.map(row.bundles, bundle => c.map(bundle, c.string))
      // initialState is an additive upstream header field, not an executable setup.
      if (row.initialState !== undefined) c.object(row.initialState)
      store = new ReplayStore(row.manifest)
    } else if (row.type === 'checkpoint') {
      if (!checkpoint || row.tick !== store.tick) c.invalid()
      c.map(row.memory, c.string); checkpoint = false
    } else if (row.type === 'tick') {
      if (checkpoint || row.tick !== store.tick + 1 || row.tick > duration || row.frame?.tick !== row.tick) c.invalid()
      store.append(row.frame, row.record)
      checkpoint = row.tick > 0 && row.tick % 300 === 0
    } else if (row.type === 'footer') {
      if (checkpoint || store.tick < 0 || row.ticks !== store.tick || row.finalHash !== store.frame(store.tick).hash) c.invalid()
      c.boolean(row.completed)
      if (row.completed !== (row.ticks === duration)) c.invalid()
      footer = row
    } else c.invalid()
  }
  try {
    for await (const chunk of gzip) {
      bytes += chunk.length
      if (bytes > maxBytes) c.invalid()
      buffer += decoder.decode(chunk, { stream: true })
      let newline
      while ((newline = buffer.indexOf('\n')) !== -1) {
        line(buffer.slice(0, newline).replace(/\r$/, '')); buffer = buffer.slice(newline + 1)
      }
      if (Buffer.byteLength(buffer, 'utf8') > maxLineBytes) c.invalid()
    }
    buffer += decoder.decode()
    if (buffer) line(buffer)
    if (!store || !footer) c.invalid()
    return store
  } catch {
    // File paths, gzip diagnostics and source contents never cross IPC.
    throw new HostError('REPLAY_INVALID', 'Cannot read combat replay.')
  } finally { input.destroy(); gzip.destroy() }
}
module.exports = { ReplayStore, readReplay }
