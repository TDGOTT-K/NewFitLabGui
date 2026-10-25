// Metadata only. Eligibility never authorizes unlinking: the PowerShell archive verifier
// independently enforces liveness, exact scope, retention age, hashes and durable restore maps.
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const GiB = 1024 ** 3
const POLICY = Object.freeze({ triggerD: 15 * GiB, targetD: 30 * GiB, pauseD: 5 * GiB,
  maxSharedE: 40 * GiB, minFreeE: 50 * GiB, ttlHours: 24 })
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
function plain(file) {
  let current = path.resolve(file)
  for (;;) {
    if (fs.lstatSync(current).isSymbolicLink()) throw Error('Linked artifact path')
    const parent = path.dirname(current)
    if (parent === current) break
    current = parent
  }
  return path.resolve(file)
}
function child(root, relative) {
  if (typeof relative !== 'string' || !relative.length || /[:\\]/.test(relative) || path.isAbsolute(relative) ||
      relative.split('/').some(part => !part || part === '.' || part === '..')) throw Error('Unsafe artifact path')
  return path.join(plain(root), relative)
}
function durableNew(file, value) {
  plain(path.dirname(file))
  const data = Buffer.from(JSON.stringify(value, null, 2) + '\n')
  const fd = fs.openSync(file, 'wx')
  try { fs.writeFileSync(fd, data); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
  return { file, bytes: data.length, sha256: sha(data) }
}
function capacity({ dFree, eFree, sharedEBytes, plannedD = 0, plannedE = 0, reserveD = GiB }) {
  for (const value of [dFree, eFree, sharedEBytes, plannedD, plannedE, reserveD]) {
    if (!Number.isSafeInteger(value) || value < 0) throw Error('Capacity measurement unavailable/invalid')
  }
  return { cleanupD: dFree < POLICY.triggerD, targetReached: dFree >= POLICY.targetD,
    pauseAffectedDWrite: plannedD > 0 && (dFree < POLICY.pauseD || plannedD + reserveD > dFree),
    allowEWrite: sharedEBytes + plannedE <= POLICY.maxSharedE && eFree - plannedE >= POLICY.minFreeE }
}
async function waitForDWrite(sample, { plannedD, signal, intervalMs = 5000, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  // Called by an already-owned producer, not a new scheduler; resumes only that write.
  for (;;) {
    if (signal?.aborted) throw Error('Affected write cancelled')
    const reading = await sample()
    if (!capacity({ ...reading, plannedD }).pauseAffectedDWrite) return reading
    await wait(intervalMs)
  }
}
function measureScratch(root, { maxEntries = 200000, maxMs = 10000, now = Date.now } = {}) {
  const started = now(), pending = [plain(root)]
  if (maxMs <= 0 || maxEntries <= 0) throw Error('Shared scratch measurement incomplete; pause affected write')
  if (process.platform === 'win32' && now === Date.now) {
    // Windows enumeration already returns file sizes. Avoid tens of thousands of
    // separate stat calls without increasing the existing10s measurement deadline.
    // Only this owned, read-only query is terminated if the deadline expires.
    const result = require('node:child_process').spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-File',
      path.join(__dirname, 'retention/Measure-GuiScratch.ps1'), '-Root', pending[0],
      '-MaxEntries', String(maxEntries), '-MaxMs', String(maxMs)],
    { encoding: 'utf8', windowsHide: true, timeout: maxMs, maxBuffer: 1024 ** 2 })
    if (result.error || result.status !== 0 || now() - started >= maxMs) {
      throw Error('Shared scratch measurement incomplete; pause affected write', { cause: result.error || result.stderr })
    }
    const measured = JSON.parse(result.stdout)
    if (!Number.isSafeInteger(measured.bytes) || measured.bytes < 0 ||
        !Number.isSafeInteger(measured.entries) || measured.entries < 0 || measured.entries > maxEntries) {
      throw Error('Invalid scratch measurement; pause affected write')
    }
    return measured
  }
  let bytes = 0, entries = 0
  while (pending.length) {
    const directory = fs.opendirSync(pending.pop())
    try {
      for (let entry; (entry = directory.readSync());) {
        if (++entries > maxEntries || now() - started >= maxMs) throw Error('Shared scratch measurement incomplete; pause affected write')
        const file = path.join(directory.path, entry.name)
        // Never traverse junctions or count their targets twice.
        if (entry.isSymbolicLink()) continue
        if (entry.isDirectory()) pending.push(file)
        else if (entry.isFile()) bytes += fs.lstatSync(file).size
      }
    } finally { directory.closeSync() }
  }
  return { bytes, entries }
}
function estimatePackBytes(originalRoot) {
  plain(originalRoot)
  let bytes = 2 * 1024 ** 2 // bounded manifests, tar headers and compression overhead reserve
  for (const entry of fs.readdirSync(originalRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || !(entry.name.startsWith('keyed-settings-') || entry.name.startsWith('keyed-share-') ||
        ['host-catalog-localization', 'personal-fitting-localization'].includes(entry.name))) continue
    const directory = path.join(originalRoot, entry.name); plain(directory)
    for (const file of fs.readdirSync(directory, { withFileTypes: true })) {
      if (file.name.endsWith('.png')) {
        const source = path.join(directory, file.name); plain(source)
        if (!file.isFile()) throw Error('Non-regular pack input')
        bytes += fs.statSync(source).size + 1024
      }
    }
  }
  return bytes
}
async function awaitPackCapacity(originalRoot, outputRoot, { log = console.log, wait, statfs = fs.statfsSync,
  scratchRoot = 'E:/AO-Scratch-NewFitlab', measure = measureScratch } = {}) {
  if (process.platform !== 'win32') return
  const drive = path.parse(path.resolve(outputRoot)).root.toUpperCase()
  const planned = estimatePackBytes(originalRoot)
  const free = root => { const value = statfs(root); return value.bavail * value.bsize }
  if (drive === 'D:\\') {
    await waitForDWrite(async () => {
      const reading = { dFree: free('D:/'), eFree: 0, sharedEBytes: 0 }
      if (capacity({ ...reading, plannedD: planned }).pauseAffectedDWrite) {
        log(`Paused affected pack write: D free=${reading.dFree}, planned=${planned}; no global task gate, waiting for existing retention heartbeat`)
      }
      return reading
    }, { plannedD: planned, wait })
  } else if (drive === 'E:\\') {
    const target = path.resolve(outputRoot), root = path.resolve(scratchRoot)
    if (!target.toLowerCase().startsWith(root.toLowerCase() + path.sep)) throw Error('E output outside authorized shared scratch')
    const measured = measure(root), eFree = free('E:/')
    if (!capacity({ dFree: 0, eFree, sharedEBytes: measured.bytes, plannedE: planned }).allowEWrite) {
      throw Error(`E guard paused pack write: shared=${measured.bytes}, free=${eFree}, planned=${planned}; no D fallback`)
    }
    log(`Pack E capacity verified: shared=${measured.bytes}, free=${eFree}, planned=${planned}`)
  }
}
function productionRegistration(originalRoot, packRoot, head, manifests, env = process.env, now = new Date()) {
  plain(originalRoot); plain(packRoot)
  if (!/^[a-f0-9]{40}$/.test(head) || !Array.isArray(manifests) || !manifests.length) throw Error('Invalid production registration')
  const restoreMap = [], archives = []
  for (const manifest of manifests) {
    if (manifest.head !== head || !['settings', 'share', 'host'].includes(manifest.group) ||
        !/^[a-z]+(?:-\d{3,})?\.tar\.br$/.test(manifest.archive.name)) throw Error('Archive registration identity differs')
    const relative = `${manifest.group}/${manifest.archive.name}`
    const archive = child(packRoot, relative); plain(archive)
    archives.push({ path: relative, bytes: manifest.archive.bytes, sha256: manifest.archive.sha256,
      manifest: relative.replace(/\.tar\.br$/, '.manifest.json') })
    for (const entry of manifest.entries) {
      child(originalRoot, entry.path)
      restoreMap.push({ original: entry.path, archive: relative, member: entry.path,
        bytes: entry.bytes, sha256: entry.sha256, archiveSHA256: manifest.archive.sha256 })
    }
  }
  return { format: 'newfitlab-gui-artifacts-v1', run: env.GITHUB_RUN_ID || `local-${randomUUID()}`,
    task: env.GITHUB_JOB || 'local-review-pack', attempt: env.GITHUB_RUN_ATTEMPT || null,
    owner: env.AO_SESSION_ID || null, head, createdAt: now.toISOString(),
    retainUntil: new Date(+now + POLICY.ttlHours * 3600000).toISOString(),
    state: 'produced-not-terminal', reproducible: false,
    references: ['await-successful-terminal-binding', 'await-independent-evidence-review'],
    originalRoot: path.resolve(originalRoot), packRoot: path.resolve(packRoot),
    archives, restoreMap, terminalBindingRequired: true, automaticDeletionAuthorized: false }
}
function registerProduction(...args) {
  const value = productionRegistration(...args)
  return durableNew(path.join(value.packRoot, 'artifact-registration.v1.json'), value)
}
module.exports = { POLICY, plain, child, durableNew, capacity, waitForDWrite, measureScratch, estimatePackBytes,
  awaitPackCapacity, productionRegistration, registerProduction }
