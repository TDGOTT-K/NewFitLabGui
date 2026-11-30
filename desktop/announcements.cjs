// The renderer may request a snapshot, never a URL, version, or transport option.
const FEED_URL = 'https://imfishman.com/announcements/feed.json'
const MAX_TEXT = 200_000
const MAX_BYTES = MAX_TEXT * 4
const VERSION = /^(\d+)\.(\d+)\.(\d+)(-[a-zA-Z0-9.-]+)?$/
class InvalidFeed extends Error {}

function parseVersion(value) {
  if (typeof value !== 'string' || value.length > 100) return null
  const match = VERSION.exec(value)
  if (!match) return null
  const numbers = match.slice(1, 4).map(Number)
  return numbers.every(Number.isSafeInteger) ? { numbers, prerelease: !!match[4] } : null
}

function compare(a, b) {
  for (let i = 0; i < 3; i++) if (a.numbers[i] !== b.numbers[i]) return a.numbers[i] - b.numbers[i]
  // The admitted legacy feed treats prereleases of the same core version as one tier.
  return Number(b.prerelease) - Number(a.prerelease)
}

function selectAnnouncements(feed, appVersion, now) {
  const current = parseVersion(appVersion)
  if (!current) throw new TypeError('Unsupported application version')
  if (feed?.schemaVersion !== 1 || !Array.isArray(feed.announcements) || feed.announcements.length > 100)
    throw new TypeError('Unsupported announcement envelope')
  const seen = new Set(), items = []
  const date = value => typeof value === 'string' && value.length <= 64 ? Date.parse(value) : NaN
  for (const row of feed.announcements) {
    if (!row || typeof row.id !== 'string' || !row.id.trim() || row.id.length > 100 || seen.has(row.id)) continue
    seen.add(row.id)
    if (!['info', 'update'].includes(row.kind) || typeof row.title !== 'string' || !row.title.trim() ||
        row.title.length > 160 || typeof row.body !== 'string' || row.body.length > 16_000) continue
    const publishedAt = date(row.publishedAt)
    if (!Number.isFinite(publishedAt) || publishedAt > now) continue
    if (row.expiresAt != null && !(date(row.expiresAt) > now)) continue
    const min = parseVersion(row.minVersion), max = parseVersion(row.maxVersion)
    if (row.minVersion != null && (!min || compare(current, min) < 0)) continue
    if (row.maxVersion != null && (!max || compare(current, max) > 0)) continue
    const update = parseVersion(row.version)
    if (row.kind === 'update' && (!update || compare(current, update) >= 0)) continue
    items.push({ id: row.id, kind: row.kind, title: row.title, body: row.body, publishedAt, startup: row.startup === true })
  }
  return items.sort((a, b) => b.publishedAt - a.publishedAt)
}

async function readBounded(response) {
  if (!response.body || Number(response.headers.get('content-length')) > MAX_BYTES)
    throw new InvalidFeed('Unsupported feed size')
  const reader = response.body.getReader(), decoder = new TextDecoder('utf-8', { fatal: true })
  let size = 0, text = ''
  function decode(value, stream) {
    try { text += decoder.decode(value, { stream }) }
    catch { throw new InvalidFeed('Unsupported feed encoding') }
    if (text.length > MAX_TEXT) throw new InvalidFeed('Unsupported feed size')
  }
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_BYTES) throw new InvalidFeed('Unsupported feed size')
      decode(value, true)
    }
    decode(undefined, false)
    return text
  } catch (error) {
    void reader.cancel().catch(() => {})
    throw error
  } finally { reader.releaseLock() }
}

function createAnnouncements({ version, fetchFeed = globalThis.fetch, now = Date.now }) {
  let pending
  async function load() {
    if (!parseVersion(version)) return { status: 'unavailable' }
    let response
    try {
      response = await fetchFeed(FEED_URL, { method: 'GET', redirect: 'error', credentials: 'omit',
        cache: 'no-store', signal: AbortSignal.timeout(8_000) })
      if (!response.ok) return { status: 'unavailable' }
    } catch { return { status: 'unavailable' } }
    let text
    try { text = await readBounded(response) }
    catch (error) { return { status: error instanceof InvalidFeed ? 'invalid' : 'unavailable' } }
    try { return { status: 'available', items: selectAnnouncements(JSON.parse(text), version, now()) } }
    catch { return { status: 'invalid' } }
  }
  return () => pending ??= load().finally(() => { pending = undefined })
}

function registerAnnouncementIpc(ipc, refresh, isTrusted) {
  ipc.handle('fitlab:announcements', (event, ...args) => {
    if (!isTrusted(event) || args.length) return { status: 'unavailable' }
    return refresh()
  })
}

module.exports = { selectAnnouncements, createAnnouncements, registerAnnouncementIpc }
