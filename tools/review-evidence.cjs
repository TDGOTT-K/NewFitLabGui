// Lossless review transport only: original screenshots and test gates are untouched.
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { brotliCompressSync, brotliDecompressSync, constants } = require('node:zlib')
const { DECLARED_EVIDENCE, validateDeclaredEntries } = require('./review-evidence-registry.cjs')

const GROUPS = ['settings', 'share', 'host']
// #141: retained 423-image Host union measures 67,403,208 bytes without changing compression.
const ARCHIVE_BUDGETS = { settings: 120 * 1024 * 1024, share: 12 * 1024 * 1024, host: 72 * 1024 * 1024 }
const ARCHIVE_CAP = 125829120
const PACK_BUDGET_MS = 60_000
const LIMIT = 512 * 1024 * 1024
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const fail = message => { throw new Error(message) }
const safePath = name => {
  if (typeof name !== 'string' || !/^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/.test(name) ||
      name.split('/').some(part => part === '.' || part === '..' || /[. ]$/.test(part) ||
        /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) fail('Unsafe evidence path')
  return name
}
function noLinks(target) {
  const absolute = path.resolve(target), parsed = path.parse(absolute)
  let current = parsed.root
  for (const part of absolute.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part)
    const stat = fs.lstatSync(current)
    if (stat.isSymbolicLink()) fail('Linked evidence path')
  }
}
function regularFile(file) {
  noLinks(file)
  const stat = fs.lstatSync(file)
  if (!stat.isFile() || stat.size > LIMIT) fail('Invalid evidence file')
  return stat
}
function belongs(group, name) {
  const parts = name.split('/')
  if (parts.length !== 2 || !parts[1].endsWith('.png')) return false
  return group === 'settings' ? parts[0].startsWith('keyed-settings-') && parts[1].startsWith('settings-')
    : group === 'share' ? parts[0].startsWith('keyed-share-') && parts[1].startsWith('share-')
      : group === 'host' && ['host-catalog-localization', 'personal-fitting-localization'].includes(parts[0])
}
function inventory(root, group) {
  if (!GROUPS.includes(group)) fail('Unknown evidence group')
  noLinks(root)
  if (!fs.lstatSync(root).isDirectory()) fail('Invalid screenshot root')
  const entries = []
  for (const directory of fs.readdirSync(root).sort()) {
    const relevant = group === 'settings' ? directory.startsWith('keyed-settings-')
      : group === 'share' ? directory.startsWith('keyed-share-')
        : ['host-catalog-localization', 'personal-fitting-localization'].includes(directory)
    if (!relevant) continue
    const dir = path.join(root, directory)
    noLinks(dir)
    if (!fs.lstatSync(dir).isDirectory()) fail('Invalid evidence directory')
    for (const file of fs.readdirSync(dir)) {
      const name = `${directory}/${file}`
      if (!belongs(group, name)) continue
      safePath(name)
      const full = path.join(root, name)
      regularFile(full)
      const bytes = fs.readFileSync(full)
      entries.push({ path: name, bytes: bytes.length, sha256: digest(bytes) })
    }
  }
  // Place matching screenshot states together so solid compression shares their bytes.
  entries.sort(entryOrder)
  return entries
}
function summary(entries) {
  const directories = {}
  for (const entry of entries) {
    const key = entry.path.split('/')[0]
    const item = directories[key] ??= { count: 0, bytes: 0 }
    item.count++; item.bytes += entry.bytes
  }
  return { count: entries.length, bytes: entries.reduce((sum, entry) => sum + entry.bytes, 0), directories }
}
function entryOrder(left, right) {
  const leftName = path.posix.basename(left.path), rightName = path.posix.basename(right.path)
  return leftName < rightName ? -1 : leftName > rightName ? 1 : left.path < right.path ? -1 : left.path > right.path ? 1 : 0
}
function assertArchiveCap(group, bytes) {
  if (bytes > ARCHIVE_CAP) fail(`${group} evidence archive exceeds 120 MiB cap; single evidence group cannot be split`)
}
function partitionEntries(entries) {
  const partitions = new Map()
  for (const entry of entries) {
    const directory = entry.path.split('/')[0]
    const partition = partitions.get(directory) ?? []
    partition.push(entry)
    partitions.set(directory, partition)
  }
  return [...partitions.entries()].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0).map(([directory, partition]) => ({
    directory, entries: partition.sort(entryOrder),
  }))
}
function tarHeader(entry) {
  safePath(entry.path)
  let name = entry.path, prefix = ''
  if (Buffer.byteLength(name) > 100) {
    const slash = name.lastIndexOf('/')
    prefix = name.slice(0, slash); name = name.slice(slash + 1)
  }
  if (Buffer.byteLength(name) > 100 || Buffer.byteLength(prefix) > 155) fail('Evidence path exceeds ustar limits')
  const header = Buffer.alloc(512)
  header.write(name, 0, 100); header.write('0000644\0', 100)
  header.write('0000000\0', 108); header.write('0000000\0', 116)
  header.write(entry.bytes.toString(8).padStart(11, '0') + '\0', 124)
  header.write('00000000000\0', 136); header.fill(32, 148, 156)
  header.write('0', 156); header.write('ustar\0', 257); header.write('00', 263)
  header.write(prefix, 345, 155)
  header.write(header.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0') + '\0 ', 148)
  return header
}
const padding = bytes => (512 - bytes % 512) % 512
function validateInventory(manifest, head) {
  if (!GROUPS.includes(manifest.group) || !/^[a-f0-9]{40}$/.test(manifest.head) ||
      head && manifest.head !== head || !Array.isArray(manifest.entries) || !manifest.entries.length ||
      manifest.entries.length > 100000) fail('Invalid evidence manifest/head')
  const seen = new Set()
  for (const entry of manifest.entries) {
    safePath(entry.path)
    const folded = entry.path.toLowerCase()
    if (seen.has(folded)) fail('Duplicate evidence path collision')
    seen.add(folded)
    if (!belongs(manifest.group, entry.path) || !Number.isSafeInteger(entry.bytes) || entry.bytes < 0 ||
        entry.bytes > LIMIT || !/^[a-f0-9]{64}$/.test(entry.sha256)) fail('Invalid evidence inventory entry')
  }
  const expected = summary(manifest.entries)
  if (JSON.stringify(manifest.inventory) !== JSON.stringify(expected)) fail('Invalid evidence inventory totals')
}
function validateManifest(manifest, head) {
  validateInventory(manifest, head)
  const tarBytes = 1024 + manifest.entries.reduce((sum, entry) => sum + 512 + entry.bytes + padding(entry.bytes), 0)
  if (manifest.format !== 1 || manifest.tarBytes !== tarBytes ||
      tarBytes > LIMIT || !new RegExp(`^${manifest.group}(?:-\\d{3,})?\\.tar\\.br$`).test(manifest.archive?.name ?? '') ||
      !Number.isSafeInteger(manifest.archive.bytes) || manifest.archive.bytes <= 0 || manifest.archive.bytes > ARCHIVE_BUDGETS[manifest.group] ||
      !/^[a-f0-9]{64}$/.test(manifest.archive.sha256)) fail('Invalid evidence inventory/archive totals')
}
function verifyEvidence(archiveFile, manifestFile, options = {}) {
  regularFile(manifestFile); regularFile(archiveFile)
  if (fs.statSync(manifestFile).size > 16 * 1024 * 1024) fail('Oversized evidence manifest')
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'))
  validateManifest(manifest, options.head)
  const archive = fs.readFileSync(archiveFile)
  if (archive.length !== manifest.archive.bytes || digest(archive) !== manifest.archive.sha256) fail('Evidence archive hash mismatch')
  const decoded = brotliDecompressSync(archive, { maxOutputLength: manifest.tarBytes, info: true })
  if (decoded.engine.bytesWritten !== archive.length) fail('Trailing compressed evidence data')
  const tar = decoded.buffer
  if (tar.length !== manifest.tarBytes) fail('Evidence archive length mismatch')
  let position = 0
  const verified = []
  for (const entry of manifest.entries) {
    if (!tar.subarray(position, position + 512).equals(tarHeader(entry))) fail('Evidence tar header/path mismatch')
    position += 512
    const bytes = tar.subarray(position, position + entry.bytes)
    if (bytes.length !== entry.bytes || digest(bytes) !== entry.sha256) fail('Evidence PNG hash mismatch')
    position += entry.bytes
    if (tar.subarray(position, position + padding(entry.bytes)).some(byte => byte !== 0)) fail('Invalid evidence tar padding')
    position += padding(entry.bytes)
    verified.push({ entry, bytes })
  }
  if (tar.length - position !== 1024 || tar.subarray(position).some(byte => byte !== 0)) fail('Trailing evidence archive data')
  if (options.sourceRoot && JSON.stringify(inventory(options.sourceRoot, manifest.group)) !== JSON.stringify(manifest.entries)) {
    fail('Original evidence inventory changed')
  }
  return { manifest, verified }
}
function buildArchive(root, group, head, entries, archiveName, partition) {
  const chunks = []
  for (const entry of entries) {
    const file = path.join(root, entry.path)
    regularFile(file)
    const bytes = fs.readFileSync(file)
    if (bytes.length !== entry.bytes || digest(bytes) !== entry.sha256) fail('Original screenshot changed during packaging')
    chunks.push(tarHeader(entry), bytes, Buffer.alloc(padding(entry.bytes)))
  }
  chunks.push(Buffer.alloc(1024))
  const tarBytes = chunks.reduce((sum, bytes) => sum + bytes.length, 0)
  if (tarBytes > LIMIT) fail('Evidence archive exceeds size limit')
  const archive = brotliCompressSync(Buffer.concat(chunks), { params: {
    [constants.BROTLI_PARAM_QUALITY]: 4, [constants.BROTLI_PARAM_LGWIN]: 24,
  } })
  assertArchiveCap(group, archive.length)
  if (archive.length > ARCHIVE_BUDGETS[group]) fail(`${group} evidence archive exceeds measured transport budget`)
  return { archive, manifest: { format: 1, group, head, partition,
    inventory: summary(entries), tarBytes,
    archive: { name: archiveName, bytes: archive.length, sha256: digest(archive) }, entries } }
}
function packGroupArchives(root, output, group, head, options = {}) {
  if (!/^[a-f0-9]{40}$/.test(head)) fail('Exact evidence head required')
  const entries = inventory(root, group)
  if (!entries.length) fail(`No ${group} screenshots captured; preserving upstream result and original upload fallback`)
  validateDeclaredEntries(entries, group, options.registry ?? DECLARED_EVIDENCE)
  // Settings is the growing 120 MiB evidence set addressed by #77. Keep the
  // share/host bundles whole, within their respective 12/72 MiB budgets.
  const partitions = group === 'settings' ? partitionEntries(entries) : [{ directory: null, entries }]
  const names = partitions.length === 1
    ? [`${group}.tar.br`]
    : partitions.map((_, index) => `${group}-${String(index + 1).padStart(3, '0')}.tar.br`)
  const built = partitions.map((partition, index) => buildArchive(root, group, head, partition.entries, names[index], {
    index: index + 1, count: partitions.length, directory: partition.directory,
  }))
  noLinks(output)
  const destination = path.join(output, group)
  fs.mkdirSync(destination) // Refuse stale bundles rather than reusing or deleting them.
  const manifests = []
  for (const { archive, manifest } of built) {
    const archiveFile = path.join(destination, manifest.archive.name)
    const manifestFile = path.join(destination, manifest.archive.name.replace(/\.tar\.br$/, '.manifest.json'))
    fs.writeFileSync(archiveFile, archive, { flag: 'wx' })
    fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
    manifests.push(manifest)
  }
  const set = { format: 2, group, head, inventory: summary(entries), entries,
    archives: manifests.map(manifest => ({ ...manifest.archive,
      manifest: manifest.archive.name.replace(/\.tar\.br$/, '.manifest.json'),
    })) }
  fs.writeFileSync(path.join(destination, `${group}.set.json`), JSON.stringify(set, null, 2) + '\n', { flag: 'wx' })
  // Independently re-open every persisted archive, then re-read every original PNG.
  verifyGroup(destination, group, { sourceRoot: root, head, registry: options.registry ?? DECLARED_EVIDENCE })
  return manifests
}
function packGroup(root, output, group, head, options = {}) {
  const manifests = packGroupArchives(root, output, group, head, options)
  return manifests.length === 1 ? manifests[0] : manifests
}
function verifyArchiveSet(archives, options = {}) {
  if (!Array.isArray(archives) || !archives.length) fail('No evidence archives supplied')
  // Retain manifests only, not all decompressed tar buffers at once.
  const manifests = archives.map(archive => verifyEvidence(archive.archiveFile, archive.manifestFile, { head: options.head }).manifest)
  const group = options.group ?? manifests[0].group
  if (manifests.some(manifest => manifest.group !== group || manifest.head !== manifests[0].head)) fail('Evidence archive group/head mismatch')
  if (group !== 'settings' && manifests.reduce((sum, manifest) => sum + manifest.archive.bytes, 0) > ARCHIVE_BUDGETS[group]) {
    fail(`${group} evidence archive exceeds measured transport budget`)
  }
  const entries = manifests.flatMap(manifest => manifest.entries).sort(entryOrder)
  const seen = new Set()
  for (const entry of entries) {
    const folded = entry.path.toLowerCase()
    if (seen.has(folded)) fail('Duplicate evidence path in archive union')
    seen.add(folded)
  }
  for (const expected of [options.expectedEntries, options.sourceRoot && inventory(options.sourceRoot, group)]) {
    if (expected && JSON.stringify(entries) !== JSON.stringify([...expected].sort(entryOrder))) fail('Evidence archive union does not match original inventory')
  }
  validateDeclaredEntries(entries, group, options.registry ?? DECLARED_EVIDENCE)
  return { manifests, entries }
}
function verifyGroup(directory, group, options = {}) {
  if (!GROUPS.includes(group)) fail('Unknown evidence group')
  const setFile = path.join(directory, `${group}.set.json`)
  regularFile(setFile)
  if (fs.statSync(setFile).size > 16 * 1024 * 1024) fail('Oversized evidence manifest')
  const set = JSON.parse(fs.readFileSync(setFile, 'utf8'))
  validateInventory(set, options.head)
  if (set.format !== 2 || set.group !== group || !Array.isArray(set.archives) || !set.archives.length ||
      set.archives.length > set.entries.length) fail('Invalid evidence archive set')
  const expectedFiles = [path.basename(setFile)]
  const archives = set.archives.map(archive => {
    if (!new RegExp(`^${group}(?:-\\d{3,})?\\.tar\\.br$`).test(archive.name) ||
        archive.manifest !== archive.name.replace(/\.tar\.br$/, '.manifest.json')) fail('Invalid evidence archive set path')
    expectedFiles.push(archive.name, archive.manifest)
    return { archiveFile: path.join(directory, archive.name), manifestFile: path.join(directory, archive.manifest) }
  })
  if (new Set(expectedFiles).size !== expectedFiles.length ||
      JSON.stringify(fs.readdirSync(directory).sort()) !== JSON.stringify(expectedFiles.sort())) fail('Missing or stray evidence archive/manifest')
  const union = verifyArchiveSet(archives, { ...options, head: set.head, group, expectedEntries: set.entries })
  for (const [index, manifest] of union.manifests.entries()) {
    const { manifest: manifestName, ...archive } = set.archives[index]
    if (JSON.stringify(archive) !== JSON.stringify(manifest.archive)) fail('Evidence archive set hash/totals mismatch')
  }
  return { ...union, set }
}
function ensureParent(target) {
  const absolute = path.resolve(target), parent = path.dirname(absolute)
  if (!fs.existsSync(absolute)) {
    if (parent === absolute) fail('Missing filesystem root')
    ensureParent(parent); fs.mkdirSync(absolute)
  }
  noLinks(absolute)
  if (!fs.lstatSync(absolute).isDirectory()) fail('Invalid evidence output parent')
}
function restoreEvidence(archiveFile, manifestFile, destination, head) {
  // Validate the complete archive and manifest before creating any destination.
  const { manifest, verified } = verifyEvidence(archiveFile, manifestFile, { head })
  const target = path.resolve(destination)
  noLinks(path.dirname(target))
  fs.mkdirSync(target) // Explicitly new destination only, never overwrite existing data.
  for (const { entry, bytes } of verified) {
    const file = path.join(target, entry.path), directory = path.dirname(file)
    ensureParent(directory)
    fs.writeFileSync(file, bytes, { flag: 'wx' })
  }
  if (JSON.stringify(inventory(target, manifest.group)) !== JSON.stringify(manifest.entries)) fail('Restored evidence inventory mismatch')
  return manifest
}
function restoreGroup(directory, group, destination, options = {}) {
  // Verify the full set and its exact union before creating any destination.
  const { set, manifests, entries } = verifyGroup(directory, group, options)
  const target = path.resolve(destination)
  noLinks(path.dirname(target))
  fs.mkdirSync(target) // As for single-archive restore, never merge or overwrite existing data.
  for (const expected of manifests) {
    const archive = expected.archive.name
    const { manifest, verified } = verifyEvidence(path.join(directory, archive),
      path.join(directory, archive.replace(/\.tar\.br$/, '.manifest.json')), { head: set.head })
    if (JSON.stringify(manifest) !== JSON.stringify(expected)) fail('Evidence manifest changed during restore')
    for (const { entry, bytes } of verified) {
      const file = path.join(target, entry.path)
      ensureParent(path.dirname(file))
      fs.writeFileSync(file, bytes, { flag: 'wx' })
    }
  }
  if (JSON.stringify(inventory(target, group)) !== JSON.stringify(entries)) fail('Restored evidence inventory mismatch')
  return set
}

module.exports = { inventory, packGroup, packGroupArchives, verifyArchiveSet, verifyGroup, verifyEvidence, restoreEvidence, restoreGroup, validateDeclaredEntries,
  DECLARED_EVIDENCE, ARCHIVE_BUDGETS, ARCHIVE_CAP, PACK_BUDGET_MS }
if (require.main === module) {
  ;(async () => {
  try {
    const [command, first, second, third, fourth] = process.argv.slice(2)
    if (command === 'pack' && first && second && third && !fourth) {
      if (!fs.existsSync(first)) fail('No test-results directory exists after an early test failure; preserving upstream status and original-path upload fallback')
      // Only an affected write may wait for capacity; the unchanged60s packaging
      // deadline begins after this explicit storage pause, before all pack work.
      await require('./gui-artifact-registry.cjs').awaitPackCapacity(first, second)
      const started = Date.now()
      for (const group of GROUPS) {
        const actual = inventory(first, group).length
        if (actual === 0) fail(`No ${group} screenshots were captured; preserving upstream status and original-path upload fallback`)
        validateDeclaredEntries(inventory(first, group), group, DECLARED_EVIDENCE)
      }
      ensureParent(path.dirname(path.resolve(second)))
      fs.mkdirSync(second)
      const retainedManifests = []
      for (const group of GROUPS) {
        const manifests = packGroupArchives(first, second, group, third)
        retainedManifests.push(...manifests)
        for (const manifest of manifests) console.log(`${manifest.archive.name}: verified ${manifest.inventory.count} PNGs, ${manifest.inventory.bytes} original bytes, ${manifest.archive.bytes} archive bytes; SHA256 ${manifest.archive.sha256}; head ${manifest.head}`)
      }
      // #153: inventory at production, without changing compression, grouping, source
      // images, archive/member hashes or any acceptance budget. This is NOT terminal consent.
      const registration = require('./gui-artifact-registry.cjs').registerProduction(first, second, third, retainedManifests)
      const elapsed = Date.now() - started
      if (elapsed > PACK_BUDGET_MS) fail(`Evidence packaging/verification exceeded ${PACK_BUDGET_MS} ms (${elapsed} ms)`)
      console.log(`Packaging and full original/archive verification: ${elapsed} ms`)
      console.log(`Protected artifact registration: ${registration.file}; SHA256 ${registration.sha256}`)
    } else if (command === 'restore-group' && first && GROUPS.includes(second) && third) {
      const set = restoreGroup(first, second, third, { head: fourth })
      console.log(`Restored and verified ${set.inventory.count} original PNGs from ${set.archives.length} archives in ${path.resolve(third)}`)
    } else if (command === 'verify-group' && first && GROUPS.includes(second) && !fourth) {
      const { entries, set } = verifyGroup(first, second, { head: third })
      console.log(`Verified ${set.archives.length} archives and exact union of ${entries.length} PNGs; head ${set.head}`)
    } else if (command === 'verify' && first && second && !fourth) {
      const { manifest } = verifyEvidence(first, second, { head: third })
      console.log(`Verified ${manifest.inventory.count} PNGs; head ${manifest.head}; archive SHA256 ${manifest.archive.sha256}`)
    } else if (command === 'restore' && first && second && third) {
      const manifest = restoreEvidence(first, second, third, fourth)
      console.log(`Restored and verified ${manifest.inventory.count} original PNGs in ${path.resolve(third)}`)
    } else fail('Usage: review-evidence.cjs pack <test-results> <new-output-directory> <head> | verify-group <group-directory> <group> [head] | restore-group <group-directory> <group> <new-destination> [head] | verify <tar.br> <manifest> [head] | restore <tar.br> <manifest> <new-destination> [head]')
  } catch (error) {
    console.error(error.message); process.exitCode = 1
  }
  })()
}
