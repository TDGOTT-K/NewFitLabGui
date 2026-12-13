// Presentation only: the GUI owner supplies complete snapshots, never paths,
// transfer controls or access to browser/desktop history.
const phases = {
  export: ['handed'],
  file: ['downloading', 'paused', 'interrupted', 'completed', 'cancelled', 'error'],
  update: ['checking', 'available', 'downloading', 'downloaded', 'preparing', 'installing', 'blocked', 'cancelled', 'error'],
} as const

type Task = {
  [K in keyof typeof phases]: { kind: K; status: typeof phases[K][number] }
}[keyof typeof phases] & {
  id: string
  name: string
  time: number
  size?: number
  percent?: number
  error?: string
  notes?: readonly string[]
}

type Snapshot = readonly Task[] | undefined
export interface RecentDownloadSource {
  list(): Promise<Snapshot>
  subscribe(receive: (snapshot: Snapshot) => void): () => void
}

export type RecentDownloads = { state: 'unavailable' | 'pending' | 'error' }
  | { state: 'ready'; recent: Task[]; active: number }

function valid(row: Task) {
  return row && typeof row.id === 'string' && row.id && typeof row.name === 'string' && row.name &&
    Number.isFinite(row.time) && Number.isFinite(new Date(row.time).getTime()) &&
    Object.hasOwn(phases, row.kind) && phases[row.kind].some(status => status === row.status) &&
    (row.error == null || typeof row.error === 'string') &&
    (row.notes == null || (Array.isArray(row.notes) && row.notes.every(note => typeof note === 'string')))
}

function project(rows: Snapshot): RecentDownloads {
  if (!Array.isArray(rows)) return { state: 'unavailable' }
  const ids = new Set<string>()
  let active = 0
  for (const row of rows) {
    if (!valid(row) || ids.has(row.id)) return { state: 'unavailable' }
    ids.add(row.id)
    if (row.status === 'downloading' || row.status === 'checking' || row.status === 'preparing') active++
  }
  return { state: 'ready', active, recent: [...rows].sort((a, b) => b.time - a.time).slice(0, 4) }
}

export function observeDownloads(source: RecentDownloadSource, publish: (view: RecentDownloads) => void) {
  let live = true, received = false
  let unsubscribe: (() => void) | undefined
  publish({ state: 'pending' })
  const failed = () => { if (live && !received) publish({ state: 'error' }) }
  try {
    unsubscribe = source.subscribe(rows => {
      if (!live) return
      received = true
      publish(project(rows))
    })
    // A pushed snapshot supersedes the initial read, even if that read fails.
    void source.list().then(rows => {
      if (live && !received) publish(project(rows))
    }, failed)
  } catch { failed() }
  return () => { live = false; unsubscribe?.() }
}
