import type { CatalogClient } from '../catalog/types'
import type { FitInput, Rack } from '../engine/types'
import type { Message } from '../i18n/keyed/messages'
import { changeState, emptyFitting, engineInput, FittingUnavailable, install } from '../workbench/fitting'

export interface EftIssue { line: number; text: string; problem: Message }
type Parsed = { issues: EftIssue[]; fit?: never } |
  { issues: []; fit: { name: string; input: FitInput; notes: Message[] } }

function reject(key: 'eft.unknown' | 'eft.ambiguous' | 'eft.unsupported' | 'eft.quantity' | 'eft.syntax' | 'eft.catalog'): never {
  throw new FittingUnavailable({ key, params: {} })
}

// Search is paged and fuzzy. Never take the first suggestion as an identity.
async function resolve(catalog: CatalogClient, name: string, signal: AbortSignal) {
  const query = name.trim()
  if (!query) return reject('eft.syntax')
  let offset = 0, match: number | undefined
  for (;;) {
    signal.throwIfAborted()
    const page = await catalog.search({ query, offset, signal })
    if (page.source !== 'engine' || page.unavailable) return reject('eft.catalog')
    for (const item of page.items) {
      if (![item.englishName, item.names?.en, item.names?.zh].some(n => n?.toLowerCase() === query.toLowerCase())) continue
      if (match !== undefined && match !== item.typeId) return reject('eft.ambiguous')
      match = item.typeId
    }
    if (page.nextOffset === undefined) {
      if (page.total !== undefined && offset + page.items.length !== page.total) return reject('eft.catalog')
      break
    }
    if (page.nextOffset <= offset) return reject('eft.catalog')
    offset = page.nextOffset
  }
  signal.throwIfAborted()
  return match ?? reject('eft.unknown')
}

export async function parseEft(text: string, catalog: CatalogClient, signal: AbortSignal): Promise<Parsed> {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  if (lines.at(-1) === '') lines.pop()
  if (lines.length > 1000) return { issues: [{ line: 1001, text: lines[1000]!, problem: { key: 'eft.lines', params: {} } }] }
  const start = lines.findIndex(line => line.trim())
  const header = /^\[([^,\[\]]+),([^\[\]]+)\]$/.exec(lines[start]?.trim() ?? '')
  const name = header?.[2]?.trim()
  if (!header || !name || name.length > 120 || !header[1]!.trim()) return { issues: [
    { line: Math.max(1, start + 1), text: lines[start] ?? '', problem: { key: 'eft.syntax', params: {} } },
  ] }
  const issues: EftIssue[] = [], occupied = new Set<string>()
  const ids = new Map<string, Promise<number>>()
  function lookup(value: string) {
    const key = value.trim()
    if (!ids.has(key)) ids.set(key, resolve(catalog, key, signal))
    return ids.get(key)!
  }
  function issue(index: number, e: unknown) {
    signal.throwIfAborted()
    issues.push({ line: index + 1, text: lines[index]!, problem: e instanceof FittingUnavailable
      ? e.diagnostic : { key: 'eft.catalog', params: {} } })
  }
  let state: ReturnType<typeof emptyFitting>
  try {
    const hull = await lookup(header[1]!)
    const layout = await catalog.layout?.(hull)
    if (layout?.status !== 'available' || layout.value.source !== 'engine') return reject('eft.unsupported')
    state = emptyFitting(hull)
  } catch (e) { issue(start, e); return { issues } }
  for (let index = start + 1; index < lines.length; index++) {
    signal.throwIfAborted()
    const row = lines[index]!.trim()
    if (!row) continue
    try {
      if (row.startsWith('[')) reject('eft.syntax')
      const body = row.replace(/\s+\/offline$/i, '')
      const offline = body !== row
      const stack = /^(.+?)\s+x(\d+)$/i.exec(body)
      if (stack) {
        if (offline) reject('eft.unsupported')
        const count = Number(stack[2])
        if (!Number.isInteger(count) || count < 1 || count > 100000) reject('eft.quantity')
        const typeId = await lookup(stack[1]!)
        const bay = await catalog.inventory?.(typeId, 'eft')
        if (bay?.status !== 'available') reject('eft.unsupported')
        if (bay.value === 'drone') state.drones.push({ typeId, count, active: 0, index: state.drones.length })
        else state.cargo.push({ typeId, count })
        continue
      }
      const parts = body.split(',')
      if (parts.length > 2) reject('eft.syntax')
      const typeId = await lookup(parts[0]!)
      const slot = await catalog.loadout?.(typeId)
      if (slot?.status === 'available') {
        const key = slot.value.kind + ':' + slot.value.slot
        if (offline || parts.length !== 1 || occupied.has(key)) reject('eft.unsupported')
        occupied.add(key)
        state.input[slot.value.kind === 'implant' ? 'implants' : 'boosters'].push(typeId)
        continue
      }
      // Same declared layout, state and compatible-charge checks as a rack edit.
      let next = await install(state, catalog, typeId, null)
      const module = next.input.modules.at(-1)!
      if (offline) next = await changeState(next, catalog, module, 'offline')
      if (parts.length === 2) next = await install(next, catalog, await lookup(parts[1]!),
        { rack: module.rack, index: module.index, ammo: true })
      state = next
    } catch (e) { issue(index, e) }
  }
  signal.throwIfAborted()
  if (issues.length) return { issues }
  const input = engineInput(state)
  const notes: Message[] = []
  if (input.drones.length) notes.push({ key: 'eft.bay', params: {} })
  return { issues: [], fit: { name, input, notes } }
}

const racks: Rack[] = ['low', 'med', 'high', 'rig', 'sub']
export async function exportEft(fit: { name: string; input: FitInput; extended: boolean }, catalog: CatalogClient,
  signal: AbortSignal) {
  const { name, input, extended } = structuredClone(fit)
  if (!name.trim() || /[\[\]\r\n]/.test(name)) reject('eft.syntax')
  const names = new Map<number, string>()
  async function english(id: number) {
    signal.throwIfAborted()
    if (!names.has(id)) {
      const item = await catalog.type(id)
      signal.throwIfAborted()
      if (item.status !== 'available' || item.value.typeId !== id) return reject('eft.catalog')
      const value = item.value.names?.en ?? item.value.englishName
      if (!value?.trim() || /[\r\n]/.test(value)) return reject('eft.catalog')
      names.set(id, value)
    }
    return names.get(id)!
  }
  const sections = ['[' + await english(input.hullTypeId) + ', ' + name + ']']
  const notes: Message[] = [{ key: 'eft.privacy', params: {} }]
  for (const rack of racks) {
    const rows: string[] = []
    for (const m of input.modules.filter(m => m.rack === rack).sort((a, b) => a.index - b.index)) {
      let line = await english(m.typeId)
      if (m.chargeTypeId != null) line += ', ' + await english(m.chargeTypeId)
      if (m.state === 'offline') line += ' /offline'
      rows.push(line)
    }
    if (rows.length) sections.push(rows.join('\n'))
  }
  async function stacks(entries: { typeId: number; quantity: number }[]) {
    const rows: string[] = []
    for (const entry of entries) {
      if (!Number.isInteger(entry.quantity) || entry.quantity < 1 || entry.quantity > 100000) reject('eft.quantity')
      rows.push(await english(entry.typeId) + ' x' + entry.quantity)
    }
    if (rows.length) sections.push(rows.join('\n'))
  }
  await stacks(input.drones.map(d => ({ typeId: d.typeId, quantity: d.count })))
  await stacks(input.cargo ?? [])
  const implants: string[] = []
  for (const id of [...input.implants, ...input.boosters]) implants.push(await english(id))
  if (implants.length) sections.push(implants.join('\n'))
  if (input.modules.length || input.drones.length || input.cargo?.length)
    notes.push({ key: 'eft.loss', params: {} })
  if (extended) notes.push({ key: 'eft.extended', params: {} })
  return { text: sections.join('\n\n'), notes }
}

