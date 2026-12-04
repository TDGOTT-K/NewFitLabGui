const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { planRetention, preflight, retain } = require('./retain-review.cjs')
const { verifyPackedHeld } = require('./verify-held-review.cjs')
const { reviewLimit, reviewReserve, diagnosticsReserve } = require('./review-capacity.json')

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'review-retention-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const work = path.join(root, 'work')
  const store = path.join(root, 'store')
  const env = {
    EVIDENCE_HEAD: 'a'.repeat(40), GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '1',
    PACK_OUTCOME: 'success', REVIEW_SELECTED: 'true', UPLOAD_SETTINGS: 'failure',
    UPLOAD_SHARE: 'success', UPLOAD_HOST: 'success', UPLOAD_FAILURES: 'skipped',
  }
  const put = (name, value) => {
    const file = path.join(work, 'output/review-evidence/settings', name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, value)
    return file
  }
  return { work, store, env, put }
}

test('counts unique objects and manifest before the first write', t => {
  const { work, store, env, put } = fixture(t)
  put('one', 'abc')
  put('two', 'abc')
  const plan = planRetention(work, store, env)
  assert.equal(plan.additionalBytes, 3 + Buffer.byteLength(plan.data))
  assert.equal(plan.missing.length, 1)
  assert.equal(plan.manifest.entries.length, 2)
  assert.throws(() => retain(work, store, env, plan.additionalBytes - 1), /budget reached/)
  assert.equal(fs.existsSync(store), false)
  retain(work, store, env, plan.additionalBytes)
  assert.equal(planRetention(work, store, env).additionalBytes, 0)
  retain(work, store, env, plan.additionalBytes)
})

test('preflight counts all active bytes including unknown partial files', t => {
  const { store } = fixture(t)
  fs.mkdirSync(store)
  fs.writeFileSync(path.join(store, 'pending'), 'abc')
  assert.throws(() => preflight(store, 'true', 300_000_002), /3 used \+ 300000000 needed/)
  assert.deepEqual(preflight(store, 'true', 300_000_003), { used: 3, reserve: 300_000_000, limit: 300_000_003 })
  assert.equal(preflight(store, 'false', 32_000_003).reserve, 32_000_000)
  assert.equal(fs.readFileSync(path.join(store, 'pending'), 'utf8'), 'abc')
})

test('preflight projects the unchanged review and diagnostics reserves into shared storage', t => {
  const { store } = fixture(t)
  assert.equal(reviewLimit, 3_000_000_000)
  const projected = []
  for (const selected of ['true', 'false']) {
    assert.equal(preflight(store, selected, undefined, (...growth) => projected.push(growth)).limit, reviewLimit)
  }
  assert.deepEqual(projected, [[reviewReserve, reviewReserve], [diagnosticsReserve, diagnosticsReserve]])
  assert.throws(() => preflight(store, 'true', undefined, () => { throw new Error('shared floor') }), /shared floor/)
  assert.equal(fs.existsSync(store), false)
})

test('checks shared growth before writing unique bytes including the staging hardlink peak', t => {
  const { work, store, env, put } = fixture(t)
  const source = put('one', 'abc')
  put('duplicate', 'abc')
  const plan = planRetention(work, store, env)
  const project = (logical, physical) => {
    assert.equal(logical, 3 + 2 * plan.manifestBytes)
    assert.equal(physical, plan.additionalBytes)
    assert.equal(fs.existsSync(store), false)
    throw new Error('shared floor')
  }
  assert.throws(() => retain(work, store, env, undefined, project), /shared floor/)
  assert.equal(fs.existsSync(store), false)
  assert.equal(fs.readFileSync(source, 'utf8'), 'abc')
  retain(work, store, env)
  retain(work, store, env, undefined, (...growth) => assert.deepEqual(growth, [0, 0]))
})

test('an interrupted manifest publish leaves verified objects reusable', t => {
  const { work, store, env, put } = fixture(t)
  put('archive', 'capture')
  const first = planRetention(work, store, env)
  const link = fs.linkSync
  const mock = t.mock.method(fs, 'linkSync', (source, target) => {
    if (target.endsWith('.json')) throw new Error('interrupted publication')
    link(source, target)
  })
  assert.throws(() => retain(work, store, env), /interrupted publication/)
  mock.mock.restore()
  assert.equal(fs.existsSync(first.dest), false)
  assert.equal(fs.readFileSync(first.missing[0].dest, 'utf8'), 'capture')
  const next = planRetention(work, store, env)
  assert.equal(next.missing.length, 0)
  assert.equal(next.additionalBytes, next.manifestBytes)
  retain(work, store, env)
})

test('fails closed on corrupt matches and keeps source files', t => {
  const { work, store, env, put } = fixture(t)
  const source = put('archive', 'capture')
  const plan = planRetention(work, store, env)
  const [{ dest }] = plan.missing
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  fs.writeFileSync(dest, 'invalid')
  assert.throws(() => retain(work, store, env), /Corrupt retained object/)
  assert.equal(fs.readFileSync(dest, 'utf8'), 'invalid')
  assert.equal(fs.readFileSync(source, 'utf8'), 'capture')
  assert.equal(fs.existsSync(plan.dest), false)
})

test('keeps rejected fallback diagnostics and does not change upload coverage', t => {
  const { work, store, env, put } = fixture(t)
  put('archive', 'capture')
  fs.mkdirSync(path.join(work, 'test-results'))
  fs.writeFileSync(path.join(work, 'test-results', 'trace.zip'), 'diagnostic')
  const selected = { ...env, UPLOAD_SETTINGS: 'success', UPLOAD_FAILURES: 'failure' }
  assert.deepEqual(planRetention(work, store, selected).manifest.entries.map(entry => entry.path),
    ['test-results/trace.zip'])
  assert.equal(planRetention(work, store, { ...selected, UPLOAD_FAILURES: 'skipped' }), undefined)
})

test('held recovery verifies every group against the original screenshot root, without publishing', t => {
  const { work, store, env, put } = fixture(t)
  put('settings.set.json', 'settings fixture')
  for (const group of ['share', 'host']) {
    const dir = path.join(work, 'output/review-evidence', group)
    fs.mkdirSync(dir)
    fs.writeFileSync(path.join(dir, group + '.set.json'), group + ' fixture')
  }
  const seen = []
  const manifest = verifyPackedHeld(work, '123-1', env.EVIDENCE_HEAD, (dir, group, options) => {
    assert.equal(dir, path.join(work, 'output/review-evidence', group))
    assert.equal(options.sourceRoot, path.join(work, 'test-results'))
    assert.equal(options.head, env.EVIDENCE_HEAD)
    seen.push(group)
  })
  assert.deepEqual(seen, ['settings', 'share', 'host'])
  assert.deepEqual(manifest.entries.map(entry => entry.path),
    ['output/review-evidence/settings/settings.set.json', 'output/review-evidence/share/share.set.json',
      'output/review-evidence/host/host.set.json'])
  assert.throws(() => verifyPackedHeld(work, '123-1', env.EVIDENCE_HEAD, (_, group) => {
    if (group === 'host') throw new Error('Synthetic corrupt Host archive')
  }), /corrupt Host/)
  assert.equal(fs.existsSync(store), false)
})
