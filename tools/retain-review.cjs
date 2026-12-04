// Preserve failed transports locally. Only complete, verified maps become visible to consumers.
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const policy = require('./review-capacity.json')

const STORE = 'D:/FitLabData/review'
const LIMIT = policy.reviewLimit
// The full #382 pack was 284,560,969 bytes. Leave room for its manifest and growth.
// The smaller reserve covers ordinary diagnostics on non-UI runs.
const REVIEW_RESERVE = policy.reviewReserve
const DIAGNOSTICS_RESERVE = policy.diagnosticsReserve

function requireRunnerGrowth(logical, physical) {
  execFileSync('C:/Main/IT/Python/3.9/python.exe', ['-B', path.join(__dirname, 'review_storage.py'),
    String(logical), String(physical)], { stdio: 'inherit' })
}

function sharedGuard(store) {
  const canonical = file => path.resolve(file).toLowerCase()
  return canonical(store) === canonical(STORE) ? requireRunnerGrowth : () => {}
}

function hash(file) {
  const digest = createHash('sha256')
  const fd = fs.openSync(file, 'r')
  const buffer = Buffer.allocUnsafe(1024 * 1024)
  try {
    let count
    while ((count = fs.readSync(fd, buffer)) > 0) digest.update(buffer.subarray(0, count))
  } finally { fs.closeSync(fd) }
  return digest.digest('hex')
}

function ordinary(file) {
  const stat = fs.lstatSync(file)
  const canonical = value => process.platform === 'win32' ? value.toLowerCase() : value
  if (stat.isSymbolicLink() || canonical(fs.realpathSync.native(file)) !== canonical(path.resolve(file)))
    throw new Error('Linked evidence path: ' + file)
  return stat
}

function statIfPresent(file) {
  try { return ordinary(file) } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return undefined
  }
}

function* walk(root) {
  const stat = statIfPresent(root)
  if (!stat) return
  if (!stat.isDirectory()) throw new Error('Expected evidence directory: ' + root)
  for (const name of fs.readdirSync(root).sort()) {
    const file = path.join(root, name)
    const stat = ordinary(file)
    if (stat.isDirectory()) yield* walk(file)
    else if (stat.isFile()) yield file
    else throw new Error('Unsupported evidence entry: ' + file)
  }
}

function storeBytes(store) {
  let bytes = 0
  for (const file of walk(store)) bytes += ordinary(file).size
  return bytes
}

function requireCapacity(used, required, limit) {
  if (used + required > limit) {
    throw new Error(`Review store budget reached: ${used} used + ${required} needed > ${limit} bytes. Preserve evidence and request operator rotation.`)
  }
}

function preflight(store, reviewSelected, limit = LIMIT, requireGrowth = sharedGuard(store)) {
  if (!['true', 'false'].includes(reviewSelected)) throw new Error('Missing review upload selection')
  const used = storeBytes(store)
  const reserve = reviewSelected === 'true' ? REVIEW_RESERVE : DIAGNOSTICS_RESERVE
  requireCapacity(used, reserve, limit)
  requireGrowth(reserve, reserve)
  return { used, reserve, limit }
}

const objectPath = (store, sha) => path.join(store, 'objects', sha.slice(0, 2), sha)

function verifyObject(file, sha, bytes, stat = ordinary(file)) {
  if (!stat.isFile() || stat.size !== bytes || hash(file) !== sha) {
    throw new Error('Corrupt retained object: ' + file)
  }
}

function sourceInventory(work, env) {
  const id = env.GITHUB_RUN_ID + '-' + env.GITHUB_RUN_ATTEMPT
  if (!/^[1-9]\d*-[1-9]\d*$/.test(id) || !/^[0-9a-f]{40}$/.test(env.EVIDENCE_HEAD))
    throw new Error('Missing evidence identity')
  const sources = []
  if (env.PACK_OUTCOME === 'success') {
    if (env.REVIEW_SELECTED === 'true')
      for (const group of ['settings','share','host'])
        if (env['UPLOAD_' + group.toUpperCase()] !== 'success')
          sources.push('output/review-evidence/' + group)
  }
  if ((env.PACK_OUTCOME !== 'success' && env.UPLOAD_FAILURES !== 'success') ||
      ['failure','cancelled'].includes(env.UPLOAD_FAILURES)) sources.push('test-results')
  if (!sources.length) return
  const entries = []
  const objects = new Map()
  for (const source of sources) {
    const start = entries.length
    for (const file of walk(path.join(work, source))) {
      const bytes = ordinary(file).size
      const sha = hash(file)
      if (!objects.has(sha)) objects.set(sha, { file, sha, bytes })
      entries.push({ path: path.relative(work, file).split(path.sep).join('/'), sha256: sha, bytes })
    }
    if (entries.length === start && source !== 'test-results') throw new Error('Missing evidence: '+source)
  }
  return { manifest: { head: env.EVIDENCE_HEAD, run: id, pack: env.PACK_OUTCOME, entries }, objects }
}

function planRetention(work, store, env) {
  const source = sourceInventory(work, env)
  if (!source) return
  const { manifest, objects } = source
  const used = storeBytes(store)
  const missing = []
  for (const object of objects.values()) {
    const dest = objectPath(store, object.sha)
    const stat = statIfPresent(dest)
    if (stat) verifyObject(dest, object.sha, object.bytes, stat)
    else missing.push({ ...object, dest })
  }
  const dest = path.join(store, 'runs', manifest.run + '.json')
  const data = JSON.stringify(manifest) + '\n'
  const present = statIfPresent(dest)
  if (present && (!present.isFile() || fs.readFileSync(dest, 'utf8') !== data)) {
    throw new Error('Conflicting retained manifest: ' + dest)
  }
  const manifestBytes = present ? 0 : Buffer.byteLength(data)
  const additionalBytes = missing.reduce((sum, object) => sum + object.bytes, manifestBytes)
  return { manifest, dest, data, used, manifestBytes, missing, additionalBytes }
}

function retain(work, store, env, limit = LIMIT, requireGrowth = sharedGuard(store)) {
  const plan = planRetention(work, store, env)
  if (!plan) return
  const { manifest, dest, data, missing } = plan
  requireCapacity(plan.used, plan.additionalBytes, limit)
  // The shared guard counts hardlinks by path. All copies are exclusive and
  // only one staging file exists at a time, but count its peak overlap.
  let physical = 0, logical = 0
  for (const bytes of [...missing.map(object => object.bytes), plan.manifestBytes]) {
    logical = Math.max(logical, physical + 2 * bytes)
    physical += bytes
  }
  requireGrowth(logical, physical)
  if (plan.additionalBytes || missing.length) {
    fs.mkdirSync(store, { recursive: true })
    ordinary(store)
    // A private staging directory makes cleanup safe even if a publish is interrupted.
    // An interrupted run can leave complete CAS objects and scratch files. Keep both
    // counted and preserve any unknown objects for operator inspection.
    const staging = fs.mkdtempSync(path.join(store, '.retain-' + randomUUID() + '-'))
    const tmp = path.join(staging, 'pending')
    function publish(target, write, verify) {
      const dir = path.dirname(target)
      fs.mkdirSync(dir, { recursive: true })
      ordinary(dir)
      try {
        write(tmp)
        verify(tmp)
        try { fs.linkSync(tmp, target) } catch (error) {
          if (error.code !== 'EEXIST') throw error
          verify(target)
        }
      } finally {
        if (statIfPresent(tmp)) fs.unlinkSync(tmp)
      }
    }
    try {
      for (const { file, dest: target, sha, bytes } of missing) {
        publish(target, tmp => fs.copyFileSync(file, tmp, fs.constants.COPYFILE_EXCL),
          file => verifyObject(file, sha, bytes))
      }
      if (plan.manifestBytes) {
        publish(dest, tmp => fs.writeFileSync(tmp, data, { flag: 'wx' }), file => {
          if (!ordinary(file).isFile() || fs.readFileSync(file, 'utf8') !== data) {
            throw new Error('Conflicting retained manifest: ' + file)
          }
        })
      }
    } finally {
      fs.rmdirSync(staging)
    }
  }
  if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, 'Verified local manifest: '+dest+'\n')
  console.log('Verified local review manifest: '+dest+' ('+manifest.entries.length+' files)')
}

module.exports = { retain, planRetention, preflight, sourceInventory, STORE, LIMIT }
if (require.main === module) {
  const command = process.argv[2]
  const work = process.argv[3] ?? process.cwd()
  if (command === '--preflight') {
    console.log('Local review retention capacity:', preflight(STORE, process.argv[3]))
  } else if (command === '--plan') {
    const plan = planRetention(work, STORE, process.env)
    if (!plan) throw new Error('No review retention inputs selected')
    console.log(JSON.stringify({
      ...plan.manifest, used: plan.used, limit: LIMIT, additionalBytes: plan.additionalBytes,
      manifestBytes: plan.manifestBytes, missingHashes: plan.missing.map(object => object.sha),
    }))
  } else {
    throw new Error('Expected --preflight or --plan. For manual recovery use reclaim-review.py recover-packed.')
  }
}
