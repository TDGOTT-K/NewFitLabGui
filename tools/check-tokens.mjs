// Fails if any source file outside src/styles/tokens.css uses a raw hex color.
// Keeps the palette in one place so the new UI cannot drift from the old one piecemeal.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../src', import.meta.url))
const allowed = new Set(['styles/tokens.css'])
const hex = /#[0-9a-fA-F]{3,8}\b|\b(?:rgb|rgba|hsl|hsla)\([^)]*\)/g
const failures = []

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const file = join(dir, name)
    if (statSync(file).isDirectory()) { walk(file); continue }
    if (!/\.(svelte|css|ts)$/.test(name)) continue
    const rel = relative(root, file).replaceAll('\\', '/')
    if (allowed.has(rel)) continue
    readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      // Skip HTML entities like &#x2212; and in-page anchors like href="#library".
      const stripped = line.replace(/&#x?[0-9a-fA-F]+;/g, '').replace(/href=["']#[\w-]+["']/g, '')
      for (const m of stripped.matchAll(hex)) failures.push(`${rel}:${i + 1}: ${m[0]}`)
    })
  }
}

walk(root)
if (failures.length) {
  console.error('Raw hex colors outside src/styles/tokens.css:\n' + failures.join('\n'))
  process.exit(1)
}
console.log('check-tokens: ok')
