// Independent readback of the PowerShell reclamation: official pack verifier, byte/SHA
// journal bindings, all protected uncovered originals, original index prefix, real restores.
// Writes only small NEW proof/registration files. Never removes or overwrites anything.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict')
const { createHash, randomUUID } = require('node:crypto')
const { verifyEvidence } = require('../review-evidence.cjs')
const { plain, child, durableNew } = require('../gui-artifact-registry.cjs')
const base = 'D:/AI/Workspaces/OrchestratorPilot/newfitlab/state/worktrees/newfitlabgui'
const runs = [
  ['newfitlabgui-47-reliability122/output/pr123-aa09250-run40005648855-attempt1', '122'],
  ['newfitlabgui-47-equipment124/output/pr125-7194ca2-run40013897914-attempt1', '124'],
  ['newfitlabgui-47-generators126/output/pr127-6add913-run40022934434-attempt1', '126'],
]
const hash = data => createHash('sha256').update(data).digest('hex')
const read = file => { plain(file); return fs.readFileSync(file) }
const json = file => JSON.parse(read(file))
const proof = path.resolve('output', `cleanup-independent-${randomUUID()}`)
plain(path.dirname(proof)); fs.mkdirSync(proof)
const results = []
for (const [relative, task] of runs) {
  const root = child(base, relative), binding = json(child(root, 'bindings.json'))
  assert.equal(binding.repository, 'TDGOTT-K/NewFitLabGui'); assert.equal(binding.conclusion, 'success')
  assert.equal(binding.incomplete, false)
  const originals = child(root, 'originals'), pack = child(root, 'pack')
  for (const name of ['original-inventory.json', 'packed-inventory.json']) {
    const pin = binding.pins.filter(item => item.path === name)
    assert.equal(pin.length, 1); assert.equal(hash(read(child(root, name))), pin[0].sha256.toLowerCase())
  }
  const inventory = json(child(root, 'original-inventory.json'))
  const packed = json(child(root, 'packed-inventory.json'))
  const archiveMap = new Map(), content = new Set()
  let archiveCount = 0
  for (const pin of packed.filter(item => item.path.endsWith('.manifest.json'))) {
    const manifestPath = child(pack, pin.path)
    assert.equal(hash(read(manifestPath)), pin.sha256.toLowerCase())
    const manifest = json(manifestPath), archivePath = child(path.dirname(manifestPath), manifest.archive.name)
    const verified = verifyEvidence(archivePath, manifestPath, { head: binding.head })
    // Keep only metadata, never a second full expanded screenshot tree.
    const entries = new Map(verified.manifest.entries.map(entry => [entry.path, entry]))
    archiveMap.set(path.resolve(archivePath).toLowerCase(), { manifestPath, archivePath, manifest, entries })
    for (const entry of entries.values()) content.add(`${entry.bytes}:${entry.sha256.toLowerCase()}`)
    archiveCount++
  }
  assert.equal(archiveCount, 254)
  const journalPath = child(root, 'cleanup-restore-index.jsonl'), journal = read(journalPath)
  assert.equal(journal.at(-1), 10, 'complete final JSONL row')
  const rows = journal.toString('utf8').split('\n').filter(Boolean).map(line => JSON.parse(line))
  assert.equal(rows.length, 4964); assert.equal(new Set(rows.map(row => row.Relative.toLowerCase())).size, rows.length)
  if (task === '122') {
    assert.equal(hash(journal.subarray(0, 3515304)), '958c48cd36a6573a87845b999e6a858e9e4708ec876fa45812a9db0ef93b54d9', 'original3732 rows remain byte-identical prefix')
  }
  const indexed = new Map(rows.map(row => [row.Relative, row]))
  let missing = 0, uncovered = 0, logicalBytes = 0
  for (const original of inventory) {
    const file = child(originals, original.path), exists = fs.existsSync(file)
    if (!content.has(`${original.bytes}:${original.sha256.toLowerCase()}`) || !original.path.toLowerCase().endsWith('.png')) {
      assert(exists, 'uncovered original retained'); assert.equal(hash(read(file)), original.sha256.toLowerCase())
      assert.equal(fs.statSync(file).size, original.bytes); uncovered++; continue
    }
    const row = indexed.get(original.path); assert(row, 'missing duplicate has durable restore row')
    assert.equal(row.SHA256.toLowerCase(), original.sha256.toLowerCase()); assert.equal(row.Bytes, original.bytes)
    assert.equal(path.resolve(row.Path).toLowerCase(), path.resolve(file).toLowerCase())
    const archive = archiveMap.get(path.resolve(row.Archive).toLowerCase()); assert(archive)
    assert.equal(row.ArchiveSHA256.toLowerCase(), archive.manifest.archive.sha256.toLowerCase())
    const member = archive.entries.get(row.Member); assert(member)
    assert.equal(member.sha256.toLowerCase(), original.sha256.toLowerCase()); assert.equal(member.bytes, original.bytes)
    assert(!exists, 'reclaimed duplicate is actually absent'); missing++; logicalBytes += original.bytes
  }
  assert.equal(missing, 4964); assert.equal(uncovered, 113)
  // A genuine post-cleanup mapping, restored under its exact relative alias in a NEW private proof.
  const selected = rows.at(-1), archive = archiveMap.get(path.resolve(selected.Archive).toLowerCase())
  const decoded = verifyEvidence(archive.archivePath, archive.manifestPath, { head: binding.head })
  const member = decoded.verified.find(item => item.entry.path === selected.Member); assert(member)
  const destination = path.join(proof, `task-${task}`, selected.Relative)
  fs.mkdirSync(path.dirname(destination), { recursive: true }); plain(path.dirname(destination))
  const restored = fs.openSync(destination, 'wx')
  try { fs.writeFileSync(restored, member.bytes); fs.fsyncSync(restored) } finally { fs.closeSync(restored) }
  assert.equal(hash(read(destination)), selected.SHA256.toLowerCase()); assert.equal(fs.statSync(destination).size, selected.Bytes)
  const registration = { format: 'newfitlab-gui-retained-run-v1', runRoot: path.resolve(root),
    run: String(binding.runId), task: `issue-${task}`, owner: 'newfitlabgui-47', head: binding.head,
    state: 'successful-merged-and-independently-reclaimed', reproducible: false,
    references: ['retain-archives', 'retain-restore-index', 'retain-uncovered-originals'],
    retention: { minimumAgeHours: 24, expiresAt: null, preserveEvidenceUntilExplicitlyReleased: true },
    reclamationComplete: true, archivedFiles: missing, uncoveredFiles: uncovered, archiveCount,
    restoreMap: { path: 'cleanup-restore-index.jsonl', bytes: journal.length, sha256: hash(journal) },
    bindingSHA256: hash(read(child(root, 'bindings.json'))), registeredAt: new Date().toISOString() }
  const registrationPath = child(root, 'artifact-retention.v1.json')
  if (fs.existsSync(registrationPath)) {
    const previous = json(registrationPath)
    assert.equal(previous.restoreMap.sha256, registration.restoreMap.sha256); assert.equal(previous.head, registration.head)
    assert.equal(previous.reclamationComplete, true)
  } else durableNew(registrationPath, registration)
  const result = { run: binding.runId, root, archiveCount, missingRecoverable: missing, uncoveredPreserved: uncovered,
    logicalBytes, journalBytes: journal.length, journalSHA256: hash(journal), restored: destination,
    restoredSHA256: hash(member.bytes), restoredBytes: selected.Bytes }
  results.push(result); console.log(JSON.stringify(result))
}
assert.equal(results.reduce((n, row) => n + row.uncoveredPreserved, 0), 339)
durableNew(path.join(proof, 'verified-cleanup.json'), { format: 1, results })
console.log(`Independent proof retained: ${proof}`)
