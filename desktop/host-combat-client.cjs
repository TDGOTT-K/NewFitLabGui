const { randomUUID } = require('node:crypto')
const { HostError } = require('./host-transport.cjs')
const { ReplayStore, readReplay } = require('./combat-replay.cjs')
const c = require('./combat-contract.cjs')

const symbolic = error => typeof error?.data?.code === 'string' ? error.data.code : error?.code
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

/** Electron-main owner. Uses the same HostTransport as fit/catalog, never a second process. */
class HostCombatClient {
  constructor(transport, { uuid = randomUUID, retryDelayMs = 100, retryLimit = 3 } = {}) {
    this.transport = transport; this.uuid = uuid; this.retryDelayMs = retryDelayMs; this.retryLimit = retryLimit
    this.sources = new Map()
    this.queue = Promise.resolve()
  }
  request(method, params) {
    const pending = this.transport.request(method, params)
    // Existing quit-drain protocol waits accepted Host work (not a claim it succeeded).
    this.queue = Promise.allSettled([this.queue, pending]).then(() => {})
    return pending
  }
  source(id, live = false) {
    const source = this.sources.get(c.string(id))
    if (!source) throw new HostError('SOURCE_NOT_FOUND', 'Combat source unavailable.')
    if (live && source.mode !== 'live') throw new HostError('REPLAY_READ_ONLY', 'Replays are read-only.')
    return source
  }
  async open(input) {
    const result = c.open(await this.request('scenario.open', structuredClone(c.input(input))))
    const sourceId = this.uuid(), store = new ReplayStore(result.manifest)
    store.append(result.frame, null)
    this.sources.set(sourceId, { sourceId, mode: 'live', sessionId: result.sessionId, store,
      tick: 0, revision: 0, recordBytes: null, recordBudgetBytes: null, stopped: false,
      pending: null, running: false, closing: false })
    return this.status(sourceId)
  }
  async openReplay(path) {
    const store = await readReplay(path), sourceId = this.uuid()
    this.sources.set(sourceId, { sourceId, mode: 'replay', store, tick: store.tick, revision: null,
      recordBytes: null, recordBudgetBytes: null, stopped: true, pending: null })
    return this.status(sourceId)
  }
  status(id) {
    const s = this.source(id)
    return { sourceId: id, mode: s.mode,
      label: s.mode === 'live' ? 'NewFitlab Host' : 'Replay file (read-only; not re-simulated)',
      tick: s.tick, revision: s.revision, recordBytes: s.recordBytes, recordBudgetBytes: s.recordBudgetBytes,
      stopped: s.stopped, pending: s.pending ? { method: s.pending.method, opId: s.pending.params.opId } : null }
  }
  manifest(id) { return this.source(id).store.manifest }
  async frame(id, tick) { const s = this.source(id); await this.ensure(s, tick); return s.store.frame(tick) }
  async record(id, tick) { const s = this.source(id); await this.ensure(s, tick); return s.store.record(tick) }
  async entity(id, entityId, tick) { const s = this.source(id); await this.ensure(s, tick); return s.store.entity(entityId, tick) }
  async ensure(s, tick) {
    c.integer(tick)
    if (s.mode === 'live' && tick <= s.tick && s.store.tick < tick) await this.fill(s)
  }
  async frames(id, fromTick, toTick) {
    const s = this.source(id)
    c.integer(fromTick); c.integer(toTick)
    if (fromTick > toTick || toTick > s.tick) c.invalid()
    await this.ensure(s, toTick)
    const frames = [], records = []
    for (let tick = fromTick; tick <= toTick; tick++) { frames.push(s.store.frame(tick)); records.push(s.store.record(tick)) }
    return { frames, records }
  }
  fill(s, supplied = { frames: [], records: [] }) {
    if (s.filling) return s.filling
    s.filling = this.fillRange(s, supplied).finally(() => { s.filling = null })
    return s.filling
  }
  async fillRange(s, supplied) {
    const entries = new Map(supplied.frames.map((f, i) => [f.tick, { frame: f, record: supplied.records[i] }]))
    let tick = s.store.tick + 1
    while (tick <= s.tick) {
      if (!entries.has(tick)) {
        let end = tick
        // Bounded pages avoid asking Host for its entire potentially large session in one line.
        while (end < s.tick && end - tick < 15 && !entries.has(end + 1)) end++
        const result = c.range(await this.request('scenario.frames',
          { sessionId: s.sessionId, fromTick: tick, toTick: end }))
        if (result.frames.length !== end - tick + 1 || result.frames.some((f, i) => f.tick !== tick + i)) c.invalid()
        result.frames.forEach((f, i) => entries.set(f.tick, { frame: f, record: result.records[i] }))
      }
      const entry = entries.get(tick)
      s.store.append(entry.frame, entry.record); tick++
    }
  }
  step(id, options = {}) { return this.operation(id, 'scenario.step', c.stepInput(options)) }
  apply(id, input) { return this.operation(id, 'scenario.apply', c.applyInput(input)) }
  operation(id, method, input) {
    const s = this.source(id, true)
    if (s.closing || s.running) return Promise.reject(new HostError('SESSION_BUSY', 'Session busy.'))
    if (s.pending) return Promise.reject(new HostError('OPERATION_PENDING', 'Retry the unresolved operation first.'))
    if (s.stopped) return Promise.reject(new HostError('RECORD_BUDGET_EXHAUSTED', 'Recording budget exhausted.'))
    s.pending = { method, params: { ...structuredClone(input), sessionId: s.sessionId,
      opId: this.uuid(), expectedRevision: s.revision }, uncertain: false }
    return this.execute(s)
  }
  retry(id) {
    const s = this.source(id, true)
    if (!s.pending) return Promise.reject(new HostError('NO_PENDING_OPERATION', 'No unresolved combat operation.'))
    if (s.running || s.closing) return Promise.reject(new HostError('SESSION_BUSY', 'Session busy.'))
    return this.execute(s)
  }
  async execute(s) {
    s.running = true
    const op = s.pending
    try {
      let raw
      for (let attempt = 0; ; attempt++) {
        if (attempt > 0 && s.closing) throw new HostError('SESSION_CLOSING', 'Session closing.')
        try { raw = await this.request(op.method, op.params); break }
        catch (error) {
          const code = symbolic(error)
          if (code === 'ENGINE_TIMEOUT') op.uncertain = true
          if (attempt < this.retryLimit && (code === 'ENGINE_TIMEOUT' || code === 'SESSION_BUSY' && op.uncertain)) {
            await wait(this.retryDelayMs); continue
          }
          if (code === 'REVISION_MISMATCH') {
            const details = c.object(error.data?.details)
            s.revision = c.integer(details.revision); s.tick = c.integer(details.tick)
            s.pending = null
            await this.fill(s) // Recover history, but never re-submit a stale intent with a new revision.
          } else if (code === 'RECORD_BUDGET_EXHAUSTED') {
            const details = c.object(error.data?.details)
            s.recordBytes = c.integer(details.recordBytes); s.recordBudgetBytes = c.integer(details.recordBudgetBytes)
            // A too-large apply is an atomic rejection, not exhaustion of the remaining budget.
            s.stopped = s.recordBytes >= s.recordBudgetBytes
            s.pending = null
          } else if (!(op.uncertain && (code === 'ENGINE_TIMEOUT' || code === 'SESSION_BUSY'))) s.pending = null
          throw error
        }
      }
      const result = op.method === 'scenario.step' ? c.step(raw) : c.apply(raw)
      if (result.opId !== op.params.opId || result.revision !== op.params.expectedRevision + 1) c.invalid()
      s.revision = result.revision
      if (op.method === 'scenario.step') {
        if (result.tick < s.tick) c.invalid()
        s.tick = result.tick; s.recordBytes = result.recordBytes; s.recordBudgetBytes = result.recordBudgetBytes
        s.stopped = result.stopReason === 'RECORD_BUDGET'
        // Commit the operation before gap recovery: a failed read must not execute it again.
        s.pending = null
        await this.fill(s, result)
      } else s.pending = null
      return result
    } finally { s.running = false }
  }
  async observe(id, owner) {
    const s = this.source(id, true)
    const result = c.observe(await this.request('scenario.observe', { sessionId: s.sessionId, owner: c.string(owner) }))
    if (result.owner !== owner) c.invalid()
    return result
  }
  async cancel(id) {
    const s = this.source(id, true)
    c.object(await this.request('scenario.cancel', { sessionId: s.sessionId })); return null
  }
  async export(id, path) {
    const s = this.source(id, true)
    if (s.running || s.pending || s.closing) throw new HostError('SESSION_BUSY', 'Session busy.')
    c.string(path)
    return c.exported(await this.request('scenario.export', { sessionId: s.sessionId, path }))
  }
  async close(id) {
    const s = this.source(id)
    if (s.mode === 'replay') { this.sources.delete(id); return null }
    if (!s.closePromise) {
      s.closing = true
      s.closePromise = this.request('scenario.close', { sessionId: s.sessionId }).then(result => {
        c.object(result); this.sources.delete(id); return null
      }).catch(error => { s.closing = false; s.closePromise = null; throw error })
    }
    return s.closePromise
  }
}
module.exports = { HostCombatClient }
