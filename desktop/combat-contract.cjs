const { HostError } = require('./host-transport.cjs')
const invalid = () => { throw new HostError('COMBAT_SCHEMA', 'Invalid combat-replay-v1 data.') }
const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : invalid()
const array = value => Array.isArray(value) ? value : invalid()
const string = value => typeof value === 'string' ? value : invalid()
const number = value => typeof value === 'number' && Number.isFinite(value) ? value : invalid()
const integer = value => Number.isSafeInteger(value) && value >= 0 ? value : invalid()
const boolean = value => typeof value === 'boolean' ? value : invalid()
const nullable = (value, check) => value === null ? null : check(value)
const optional = (value, check) => value === undefined ? undefined : check(value)
const vector = value => { if (array(value).length !== 3) invalid(); value.forEach(number); return value }
function fields(value, names, check) { object(value); for (const name of names.split(' ')) check(value[name]); return value }
function map(value, check) { Object.values(object(value)).forEach(check); return value }
function keys(value, allowed) {
  object(value)
  if (Object.keys(value).some(key => !allowed.split(' ').includes(key))) invalid()
  return value
}
function json(value, depth = 0) {
  if (depth > 64) invalid()
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') return number(value)
  if (Array.isArray(value)) value.forEach(entry => json(entry, depth + 1))
  else Object.values(object(value)).forEach(entry => json(entry, depth + 1))
  return value
}
function command(value) {
  keys(value, 'ship action module target timeUs range quantity enabled')
  fields(value, 'ship action', string)
  for (const key of ['module', 'target']) optional(value[key], v => nullable(v, string))
  for (const key of ['timeUs', 'quantity']) optional(value[key], integer)
  optional(value.range, number); optional(value.enabled, boolean)
  return value
}
function diagnostic(value) { fields(value, 'path reason', string); fields(value, 'typeId effectId', integer); return value }
function entityInfo(value) {
  fields(value, 'id kind team name', string)
  if (!['ship', 'drone', 'fighter', 'missile', 'bomb'].includes(value.kind)) invalid()
  fields(value, 'ownerId parentId', v => nullable(v, string))
  fields(value, 'typeId groupId', integer); nullable(value.radius, number)
  map(value.base, v => nullable(v, number))
  array(value.modules).forEach(m => { fields(m, 'path rack', string); integer(m.typeId) })
  return value
}
function manifest(value) {
  fields(value, 'schemaVersion engineVersion ruleSetId', string)
  if (value.schemaVersion !== 'combat-replay-v1') invalid()
  fields(value, 'dataBuild seed tickUs', integer)
  if (value.tickUs <= 0) invalid()
  array(value.teams).forEach(t => fields(t, 'id name color', string))
  array(value.entities).forEach(entityInfo)
  if (new Set(value.entities.map(e => e.id)).size !== value.entities.length) invalid()
  array(value.missingFields).forEach(m => fields(m, 'field scope reason', string))
  array(value.degraded).forEach(diagnostic)
  optional(value.setupSourceHash, v => nullable(v, string))
  return value
}
function moduleInfo(value) {
  fields(value, 'path state', string)
  fields(value, 'targetId blocked', v => nullable(v, string))
  fields(value, 'cycleStartUs cycleUs chargeTypeId charges', v => nullable(v, integer))
  fields(value, 'heat damaged hitpoints capacity', v => nullable(v, number))
  fields(value, 'desiredActive autoRepeat cycling deactivating canOverload', boolean)
  fields(value, 'overload overloadApplied burnedOut', v => nullable(v, boolean))
  nullable(value.reload, v => fields(v, 'startUs endUs chargeTypeId', integer))
}
function frame(value) {
  fields(value, 'tick timeUs', integer); string(value.hash)
  array(value.entities).forEach(e => {
    fields(e, 'id state', string); fields(e, 'pos vel heading', vector)
    nullable(e.hp, vector); nullable(e.cap, number)
    nullable(e.nav, n => { string(n.mode); nullable(n.targetId, string); fields(n, 'distance speedFraction', v => nullable(v, number)) })
    array(e.locks).forEach(l => {
      fields(l, 'targetId state', string); fields(l, 'startUs completeUs', v => nullable(v, integer))
    })
    array(e.modules).forEach(moduleInfo)
    fields(e.heat, 'high mid low', v => nullable(v, number)); map(e.cur, v => nullable(v, number))
    optional(e.droneGroups, groups => array(groups).forEach(g => {
      fields(g, 'path status', string); fields(g, 'order targetId', v => nullable(v, string))
      fields(g, 'occupiedActive activeLimit', integer); fields(g, 'occupiedBandwidth bandwidthLimit', number)
      array(g.members).forEach(m => { fields(m, 'id status', string); nullable(m.targetId, string) })
    }))
  })
  if (new Set(value.entities.map(e => e.id)).size !== value.entities.length) invalid()
  array(value.activeEffects).forEach(e => {
    fields(e, 'effectId channel sourceId module targetId', string)
    fields(e, 'startUs cycleStartUs cycleUs', integer); nullable(e.endUs, integer); map(e.magnitude, number)
  })
  array(value.events).forEach(e => {
    fields(e, 'seq timeUs', integer); string(e.kind)
    fields(e, 'sourceId targetId module', v => nullable(v, string)); json(e)
    // Unknown additive event kinds are preserved, never executed.
    for (const key of ['pos', 'vel', 'heading', 'origin', 'impact']) optional(e[key], vector)
    if (e.kind === 'spawned') entityInfo(e.entity)
    if (e.kind === 'despawned') fields(e, 'entityId reason', string)
  })
  optional(value.stations, stations => array(stations).forEach(s => { string(s.id); map(s.ships, string) }))
  return value
}
function record(value) {
  integer(object(value).tick)
  array(value.commands).forEach(c => {
    fields(c, 'commandSeq order', integer); fields(c, 'owner source', string); command(c.command)
    if (!['script', 'manual', 'input'].includes(c.source)) invalid()
  })
  array(value.scripts).forEach(s => {
    string(s.owner); fields(s, 'cpuUsed cpuLimit bucket', number); array(s.logs).forEach(string); nullable(s.fault, string)
    if (object(s.memory).op === 'set') string(s.memory.value)
    else if (s.memory.op !== 'keep') invalid()
  })
  array(value.scriptReplaced).forEach(s => fields(s, 'owner bundleHash', string))
  return value
}
function range(value) {
  array(object(value).frames).forEach(frame); array(value.records).forEach(r => nullable(r, record))
  if (value.frames.length !== value.records.length) invalid()
  value.frames.forEach((f, i) => {
    if (f.tick === 0 ? value.records[i] !== null : value.records[i]?.tick !== f.tick) invalid()
    if (i > 0 && f.tick <= value.frames[i - 1].tick) invalid()
  })
  return value
}
function open(value) {
  string(object(value).sessionId); manifest(value.manifest); frame(value.frame)
  if (value.tick !== 0 || value.frame.tick !== 0 || value.frame.timeUs !== 0) invalid()
  return value
}
function step(value) {
  range(value); string(value.opId); fields(value, 'revision tick recordBytes recordBudgetBytes', integer)
  boolean(value.completed); nullable(value.stopReason, string)
  if (![null, 'BUDGET', 'CANCELED', 'RECORD_BUDGET'].includes(value.stopReason) ||
    value.completed !== (value.stopReason === null) || value.recordBudgetBytes < 1 ||
    value.stopReason === 'RECORD_BUDGET' && value.recordBytes < value.recordBudgetBytes ||
    value.frames.some(f => f.tick === 0 || f.tick > value.tick)) invalid()
  return value
}
function apply(value) {
  fields(value, 'opId', string); fields(value, 'revision effectiveTick', integer); boolean(value.accepted)
  array(value.diagnostics).forEach(diagnostic); return value
}
function observe(value) {
  string(object(value).owner); fields(value, 'tick revision', integer); string(value.memory)
  json(object(value.observation)); array(value.entities).forEach(e => json(object(e)))
  array(value.unsupported).forEach(string); return value
}
function exported(value) { fields(value, 'bytes ticks', integer); string(value.finalHash); return value }
function fit(value) {
  keys(value, 'schemaVersion hullTypeId modules drones implants boosters skills cargo')
  if (value.schemaVersion !== 'fit-eval-v1') invalid()
  integer(value.hullTypeId)
  array(value.modules).forEach(m => {
    fields(m, 'index typeId', integer)
    if (!['high', 'med', 'low', 'rig', 'sub'].includes(m.rack) || !['offline', 'online', 'active', 'overload'].includes(m.state)) invalid()
    optional(m.chargeTypeId, v => nullable(v, integer))
  })
  array(value.drones).forEach(d => fields(d, 'index typeId count active', integer))
  array(value.implants).forEach(integer); array(value.boosters).forEach(integer)
  integer(object(value.skills).defaultLevel); map(value.skills.levels, integer)
  optional(value.cargo, v => nullable(v, cargo => array(cargo).forEach(s => fields(s, 'typeId quantity', integer))))
  return value
}
function input(value) {
  keys(value, 'seed durationSeconds teams ships commands ruleSetId allowOfflineUnsupported scripts setup grids stations')
  fields(value, 'seed durationSeconds', integer)
  array(value.teams).forEach(t => fields(t, 'id name color', string))
  array(value.ships).forEach(s => { fields(s, 'id team name', string); fit(s.fit) })
  optional(value.commands, v => nullable(v, commands => array(commands).forEach(c => {
    integer(c.tick); string(c.owner); command(c.command)
  })))
  optional(value.ruleSetId, v => nullable(v, string)); optional(value.setup, v => nullable(v, string))
  optional(value.allowOfflineUnsupported, boolean)
  optional(value.scripts, v => nullable(v, scripts => map(scripts, bundle => map(bundle, string))))
  // Optional topology remains owned/admitted by Host; only JSON-safety is checked here.
  optional(value.grids, v => nullable(v, array)); optional(value.stations, v => nullable(v, array))
  json(value); return value
}
function applyInput(value) {
  keys(value, 'owner source commands'); string(value.owner)
  if (Object.hasOwn(value, 'source') === Object.hasOwn(value, 'commands')) invalid()
  if (Object.hasOwn(value, 'source')) map(value.source, string)
  else array(value.commands).forEach(command)
  return value
}
function stepInput(value) {
  keys(value, 'ticks budgetMs')
  optional(value.ticks, integer); optional(value.budgetMs, integer)
  if (value.ticks !== undefined && (value.ticks < 1 || value.ticks > 3600) || value.budgetMs !== undefined && value.budgetMs < 1) invalid()
  return value
}
module.exports = { invalid, object, array, string, number, integer, boolean, json, keys, map,
  entityInfo, manifest, frame, record, range, open, step, apply, observe, exported, input, applyInput, stepInput }
