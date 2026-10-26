const { HostError } = require('./host-transport.cjs')
const c = require('./combat-contract.cjs')

const OPERATIONS = new Set(['open', 'step', 'apply', 'retry', 'observe', 'frames', 'cancel', 'export',
  'close', 'openReplay', 'status', 'manifest', 'frame', 'record', 'entity'])
const MESSAGES = Object.freeze({
  IPC_DENIED: 'Combat operation denied.', COMBAT_SCHEMA: 'Invalid combat data or request.',
  ENGINE_START: 'Cannot start NewFitlab.', ENGINE_EXIT: 'NewFitlab exited.', ENGINE_EOF: 'NewFitlab stream closed.',
  ENGINE_IO: 'NewFitlab connection failed.', ENGINE_TIMEOUT: 'NewFitlab response timed out; retry the pending operation.',
  ENGINE_PROTOCOL: 'Invalid NewFitlab response.', ENGINE_CLOSED: 'NewFitlab connection closed.',
  SOURCE_NOT_FOUND: 'Combat source unavailable.', SOURCE_LIMIT: 'Close a combat source before opening another.',
  OPERATION_PENDING: 'Retry the unresolved combat operation first.', NO_PENDING_OPERATION: 'No unresolved combat operation.',
  REPLAY_READ_ONLY: 'Replays are read-only.', REPLAY_INVALID: 'Cannot read combat replay.',
  REVISION_MISMATCH: 'Session changed. History recovered; review before submitting another operation.',
  SESSION_BUSY: 'Session busy.', RECORD_BUDGET_EXHAUSTED: 'Recording request exceeds the budget.',
  UNSUPPORTED_MECHANISM: 'Scenario uses an unsupported mechanism.', SESSION_NOT_FOUND: 'Host session unavailable.',
  SESSION_CLOSING: 'Host session closing.', SESSION_LIMIT: 'Host session limit reached.',
  VERSION_MISMATCH: 'Incompatible scenario version.', SESSION_FAULTED: 'Host session failed.',
  EXPORT_FAILED: 'Cannot export replay.', INVALID_INPUT: 'Invalid scenario input.',
  INVALID_SETUP: 'Invalid scenario setup.', INVALID_FIT: 'Invalid scenario fit.', COMBAT_FAILURE: 'Combat operation failed.',
})
function combatFailure(error) {
  const symbolic = error?.data?.code ?? error?.code
  const code = typeof symbolic === 'string' && Object.hasOwn(MESSAGES, symbolic) ? symbolic
    : Number.isSafeInteger(error?.code) ? error.code : 'COMBAT_FAILURE'
  const result = { code, message: MESSAGES[code] ?? 'NewFitlab rejected the combat request.' }
  if (['REVISION_MISMATCH', 'RECORD_BUDGET_EXHAUSTED'].includes(code)) {
    const details = {}
    for (const key of ['revision', 'tick', 'recordBytes', 'recordBudgetBytes', 'requiredBytes']) {
      const value = error?.data?.details?.[key]
      if (Number.isSafeInteger(value) && value >= 0) details[key] = value
    }
    result.details = details
  }
  return result
}
/** Fixed methods, source ownership and native dialogs; renderer never supplies filesystem paths. */
function registerCombatIpc(ipcMain, client, isTrusted, { openFile, saveFile }) {
  const owners = new Map(), opening = new Set()
  ipcMain.handle('fitlab:combat', async (event, operation, params = {}) => {
    if (!isTrusted(event) || !OPERATIONS.has(operation)) return { ok: false, error: combatFailure({ code: 'IPC_DENIED' }) }
    try {
      c.object(params)
      const owner = event.sender
      if (!owners.has(owner)) {
        owners.set(owner, new Set())
        owner.once('destroyed', () => {
          const sources = owners.get(owner)
          owners.delete(owner)
          for (const id of sources) client.close(id).catch(() => {}) // Engine shutdown owns final disposal.
        })
      }
      const owned = owners.get(owner)
      let result
      if (operation === 'open' || operation === 'openReplay') {
        if (opening.has(owner) || owned.size >= 8) throw new HostError('SOURCE_LIMIT', 'Combat source limit.')
        opening.add(owner)
        try {
          if (operation === 'open') {
            c.keys(params, 'input'); result = await client.open(params.input)
          } else {
            c.keys(params, '')
            const path = await openFile(event)
            result = path ? await client.openReplay(path) : null
          }
          if (result) {
            if (!owners.has(owner) || owner.isDestroyed()) { await client.close(result.sourceId); throw new HostError('IPC_DENIED', 'Owner closed.') }
            owned.add(result.sourceId)
          }
        } finally { opening.delete(owner) }
      } else {
        if (!owned.has(params.sourceId)) throw new HostError('IPC_DENIED', 'Source not owned.')
        const id = params.sourceId
        switch (operation) {
          case 'step': c.keys(params, 'sourceId options'); result = await client.step(id, params.options); break
          case 'apply': c.keys(params, 'sourceId input'); result = await client.apply(id, params.input); break
          case 'observe': c.keys(params, 'sourceId owner'); result = await client.observe(id, params.owner); break
          case 'frames': c.keys(params, 'sourceId fromTick toTick'); result = await client.frames(id, params.fromTick, params.toTick); break
          case 'frame': c.keys(params, 'sourceId tick'); result = await client.frame(id, params.tick); break
          case 'record': c.keys(params, 'sourceId tick'); result = await client.record(id, params.tick); break
          case 'entity': c.keys(params, 'sourceId id tick'); result = await client.entity(id, params.id, params.tick); break
          case 'export': {
            c.keys(params, 'sourceId')
            client.source(id, true)
            const path = await saveFile(event)
            if (path && !path.endsWith('.nfreplay.jsonl.gz')) c.invalid()
            result = path ? await client.export(id, path) : null; break
          }
          default:
            c.keys(params, 'sourceId'); result = await client[operation](id)
            if (operation === 'close') owned.delete(id)
        }
      }
      return { ok: true, result }
    } catch (error) { return { ok: false, error: combatFailure(error) } }
  })
}
module.exports = { registerCombatIpc, combatFailure }
