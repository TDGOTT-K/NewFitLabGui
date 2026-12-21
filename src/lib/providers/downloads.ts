// Read-only renderer surface shared by the recent list (#279) and full view.
// Public download-center.js:2,20–28,41,67. No engine call or fallback history.
export interface DownloadTask {
  id: string
  kind: 'file' | 'export' | 'update'
  name: string
  status: string
  time?: number
  size?: number
  percent?: number
  error?: string
  path?: string
  notes?: string[]
}

export type DownloadList =
  | { state: 'unavailable' | 'pending' | 'failed' }
  | { state: 'ready'; rows: DownloadTask[] }

interface DownloadSource {
  list(): Promise<unknown>
  subscribe(receive: (list: unknown) => void): void | (() => void)
}

export function downloadSource(): DownloadSource | undefined {
  const source = (window as Window & { fitlabDesktop?: { downloads?: DownloadSource } }).fitlabDesktop?.downloads
  return typeof source?.list === 'function' && typeof source.subscribe === 'function' ? source : undefined
}

const active = new Set(['downloading', 'paused', 'interrupted', 'checking', 'available', 'preparing', 'installing', 'downloaded'])
export type DownloadFilter = 'all' | 'active' | 'finished'

export function matches(row: DownloadTask, filter: DownloadFilter, query: string) {
  return (filter === 'all' || active.has(row.status) === (filter === 'active')) &&
    row.name.toLowerCase().includes(query.toLowerCase())
}

function admit(list: unknown): DownloadList {
  if (!Array.isArray(list)) return { state: 'failed' }
  const rows: DownloadTask[] = []
  const ids = new Set<string>()
  for (const item of list) {
    if (!item || typeof item !== 'object') return { state: 'failed' }
    const { id, kind, name, status, time, size, percent, error, path, notes } = item
    if (typeof id !== 'string' || !id || ids.has(id) || typeof name !== 'string' || !name ||
        typeof status !== 'string' || !status || (kind !== 'file' && kind !== 'export' && kind !== 'update')) {
      return { state: 'failed' }
    }
    ids.add(id)
    rows.push({
      id, kind, name, status,
      time: Number.isFinite(time) && Number.isFinite(new Date(time).getTime()) ? time : undefined,
      size: Number.isFinite(size) && size >= 0 ? size : undefined,
      percent: Number.isFinite(percent) && percent >= 0 && percent <= 100 ? percent : undefined,
      error: typeof error === 'string' ? error : undefined,
      path: typeof path === 'string' ? path : undefined,
      notes: Array.isArray(notes) ? notes.filter(note => typeof note === 'string') : undefined,
    })
  }
  return { state: 'ready', rows: rows.sort((a, b) => (b.time ?? -Infinity) - (a.time ?? -Infinity)) }
}

// One subscription for the visible surface. A newer push supersedes even a
// late failure of the initial read; a detached view owns neither callback.
export function watchDownloads(publish: (list: DownloadList) => void) {
  const source = downloadSource()
  if (!source) {
    publish({ state: 'unavailable' })
    return
  }
  let live = true, updated = false
  let unsubscribe: void | (() => void)
  function receive(list: unknown) {
    if (!live || source !== downloadSource()) return
    updated = true
    publish(admit(list))
  }
  publish({ state: 'pending' })
  try {
    unsubscribe = source.subscribe(receive)
    void source.list().then(list => { if (!updated) receive(list) })
      .catch(() => { if (!updated) receive(null) })
  } catch {
    if (!updated) receive(null)
  }
  return () => {
    live = false
    if (typeof unsubscribe === 'function') unsubscribe()
  }
}
