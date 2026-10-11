import { readdir, readFile } from 'node:fs/promises'
import { inspectKeyedSource } from './keyed-code-validation.mjs'

const root = new URL('../', import.meta.url)
const boundary = JSON.parse(await readFile(new URL('src/lib/i18n/keyed/legacy-boundary.json', root), 'utf8'))
const catalogs = JSON.parse(await readFile(new URL('src/lib/i18n/keyed/catalogs/zh-CN.json', root), 'utf8'))
const keys = new Set(Object.keys(catalogs))
const used = new Set()
async function walk(directory) {
  for (const entry of await readdir(new URL(directory, root), { withFileTypes: true })) {
    const path = `${directory}/${entry.name}`
    if (entry.isDirectory()) { await walk(path); continue }
    if (!/\.(ts|svelte)$/.test(path) || /\.(test|integration|d)\.ts$/.test(path)) continue
    // Catalog/parser/typed schema infrastructure is not a UI semantic-key consumer.
    if (path.startsWith('src/lib/i18n/')) continue
    const result = inspectKeyedSource(path, await readFile(new URL(path, root), 'utf8'), keys, boundary.files.includes(path))
    result.used.forEach(key => used.add(key))
    if (result.errors.length) throw new Error(`${path}:\n${result.errors.join('\n')}`)
  }
}
await walk('src')
for (const key of keys) if (!used.has(key)) throw new Error(`Unused semantic key: ${key}`)
console.log(`Keyed code/usage gate passed (${used.size} used keys). Legacy files remain explicitly exempt, not migrated.`)
