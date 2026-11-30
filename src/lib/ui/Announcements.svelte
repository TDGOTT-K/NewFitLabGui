<script lang="ts">
  import { onMount, tick, untrack } from 'svelte'
  import { language, t } from '../settings/language.svelte'
  import { route } from '../router.svelte'
  import type { Message } from '../i18n/keyed/messages'
  import { AnnouncementStartupWindow, markDisplayedAnnouncements, readAnnouncementPreference,
    type Announcement, type AnnouncementBridge, type AnnouncementReply } from '../providers/announcements'

  let { initialRouteReady, status = $bindable(), readFailed = $bindable() }:
    { initialRouteReady: boolean; status: Message; readFailed: boolean } = $props()
  const storage = {
    getItem: (key: string) => localStorage.getItem(key),
    setItem: (key: string, value: string) => localStorage.setItem(key, value),
  }
  const unavailable = { status: 'unavailable' } satisfies AnnouncementReply
  let latest = $state.raw<AnnouncementReply>(unavailable)
  let unread = $state.raw<Set<string> | null>(null)
  let loading = $state(false)
  let request = 0
  let alive = true
  let dialog: HTMLDialogElement
  let body: HTMLDivElement
  let headingClose: HTMLButtonElement
  let acknowledge: HTMLButtonElement
  let discardStartup: (() => void) | undefined
  let startupRows = $state.raw<Announcement[] | null>(null)
  let consumeStartup: (() => boolean) | undefined
  type Display = { rows: readonly Announcement[]; opener: HTMLElement | null; owns: () => boolean; shown: boolean }
  let display = $state.raw<Display | null>(null)

  $effect(() => {
    status = loading ? ({ key: 'settings.announcements.loading', params: {} } satisfies Message)
      : latest.status === 'invalid' ? ({ key: 'settings.announcements.invalid', params: {} } satisfies Message)
      : latest.status !== 'available' ? ({ key: 'settings.announcements.unavailable', params: {} } satisfies Message)
      : latest.items.length === 0 ? ({ key: 'settings.announcements.empty', params: {} } satisfies Message)
      : !unread ? ({ key: 'settings.announcements.total', params: { total: latest.items.length } } satisfies Message)
      : ({ key: 'settings.announcements.count', params: {
        total: latest.items.length, unread: latest.items.filter(item => unread!.has(item.id)).length,
      } } satisfies Message)
  })

  function project(reply: AnnouncementReply) {
    latest = reply
    if (reply.status !== 'available') return null
    const saved = readAnnouncementPreference(storage)
    if (!saved.ok) { unread = null; readFailed = true; return null }
    readFailed = false
    const ids = new Set(saved.ids)
    unread = new Set(reply.items.filter(item => !ids.has(item.id)).map(item => item.id))
    return ids
  }

  async function query(bridge: AnnouncementBridge): Promise<AnnouncementReply> {
    try { return await bridge.refresh() } catch { return unavailable }
  }

  // A dialog that opened and closed while the response was pending still
  // interrupts the original presentation intent. Observe the history, not
  // just the current open state at completion.
  function observeBoundary(retire: () => void, except?: HTMLDialogElement) {
    const interrupts = (records: MutationRecord[]) => records.some(record => {
      if (record.type === 'attributes') return record.target instanceof HTMLDialogElement && record.target !== except && record.target !== dialog
      return [...record.addedNodes].some(node => node instanceof Element &&
        (node.matches('dialog[open]') || node.querySelector('dialog[open]')))
    })
    const observer = new MutationObserver(records => { if (interrupts(records)) retire() })
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] })
    addEventListener('hashchange', retire)
    addEventListener('pagehide', retire)
    document.addEventListener('visibilitychange', retire)
    return {
      flush: () => { if (interrupts(observer.takeRecords())) retire() },
      stop: () => {
        observer.disconnect()
        removeEventListener('hashchange', retire)
        removeEventListener('pagehide', retire)
        document.removeEventListener('visibilitychange', retire)
      },
    }
  }

  onMount(() => {
    const bridge = window.fitlabAnnouncements, originalHash = location.hash
    if (!bridge) return
    // One request per application mount. This fetch is independent of the
    // fitting/Host lifecycle; only the optional notification waits for routing.
    const startup = new AnnouncementStartupWindow(performance.now())
    const retire = () => startup.retire()
    const boundary = observeBoundary(retire)
    const editing = (target: EventTarget | null) => target instanceof HTMLElement &&
      (target.isContentEditable || target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLInputElement && !target.readOnly && !target.disabled))
    const retireOnEdit = (event: FocusEvent) => { if (editing(event.target)) retire() }
    document.addEventListener('focusin', retireOnEdit)
    discardStartup = () => {
      retire(); boundary.stop(); startupRows = null
      document.removeEventListener('focusin', retireOnEdit)
    }
    if (route.current !== 'library' || document.hidden || document.querySelector('dialog[open]') || editing(document.activeElement)) retire()
    const ownsStartup = () => alive && window.fitlabAnnouncements === bridge && route.current === 'library' &&
      location.hash === originalHash && !document.hidden && !document.querySelector('dialog[open]') && !editing(document.activeElement)
    consumeStartup = () => { boundary.flush(); return ownsStartup() && startup.take(performance.now()) }
    loading = true
    void query(bridge).then(reply => {
      if (!alive || request !== 0 || bridge !== window.fitlabAnnouncements) return
      loading = false
      const ids = project(reply)
      if (ids && reply.status === 'available') startupRows = reply.items.filter(item => item.startup && !ids.has(item.id))
      if (!startupRows?.length) discardStartup?.()
    })
    return () => { alive = false; request++; discardStartup?.(); dismiss() }
  })

  $effect(() => {
    const ready = initialRouteReady, rows = startupRows
    if (!ready || !rows?.length) return
    untrack(() => {
      const consume = consumeStartup
      startupRows = null
      if (!consume) return
      // Check again at the actual show boundary (after the rows have rendered).
      void show(rows, null, consume).finally(() => discardStartup?.())
    })
  })

  export async function view(trigger: HTMLButtonElement, parent: HTMLDialogElement, ownsSettings: () => boolean) {
    const bridge = window.fitlabAnnouncements
    if (!bridge || display || !ownsSettings()) return
    discardStartup?.()
    const token = ++request, hash = location.hash
    let interrupted = false
    const boundary = observeBoundary(() => { interrupted = true }, parent)
    const owns = () => {
      boundary.flush()
      return !interrupted && alive && token === request && ownsSettings() && !document.hidden &&
        location.hash === hash && window.fitlabAnnouncements === bridge &&
        ![...document.querySelectorAll('dialog[open]')].some(open => open !== parent && open !== dialog)
    }
    loading = true
    try {
      const reply = await query(bridge)
      if (!owns()) return
      project(reply)
      if (reply.status === 'available' && reply.items.length) await show(reply.items, trigger, owns)
    } finally {
      boundary.stop()
      if (request === token) loading = false
    }
  }

  async function show(rows: readonly Announcement[], opener: HTMLElement | null, admit: () => boolean) {
    if (display || !dialog?.isConnected) return
    const hash = location.hash
    const candidate: Display = {
      rows, opener, shown: false,
      owns: () => alive && !document.hidden && location.hash === hash && (opener === null || admit()),
    }
    display = candidate
    await tick()
    if (display !== candidate || !dialog.isConnected || !admit()) {
      if (display === candidate) display = null
      return
    }
    dialog.showModal()
    candidate.shown = true
    body.scrollTop = 0
    headingClose.focus()
  }

  function finish(acknowledged: boolean) {
    const current = display
    display = null
    if (dialog?.open) dialog.close()
    if (!acknowledged || !current?.shown || !current.owns()) return
    const saved = markDisplayedAnnouncements(storage, current.rows.map(item => item.id))
    readFailed = !saved.ok
    if (saved.ok && latest.status === 'available') {
      const ids = new Set(saved.ids)
      unread = new Set(latest.items.filter(item => !ids.has(item.id)).map(item => item.id))
    }
    const active = document.activeElement
    if (current.opener?.isConnected && (active === document.body || dialog.contains(active))) current.opener.focus()
  }
  function dismiss() { finish(false) }
  function trap(event: KeyboardEvent) {
    if (event.key !== 'Tab') return
    if (event.shiftKey && document.activeElement === headingClose) { event.preventDefault(); acknowledge.focus() }
    else if (!event.shiftKey && document.activeElement === acknowledge) { event.preventDefault(); headingClose.focus() }
  }
  const formatDate = (time: number) => language.date(time, { dateStyle: 'medium', timeZone: 'UTC' })
</script>

<svelte:window onhashchange={dismiss} onpagehide={dismiss} />
<dialog bind:this={dialog} id="announcements-dialog" aria-labelledby="announcement-heading"
  oncancel={event => { event.preventDefault(); finish(true) }} onclose={() => { if (!dialog.open) finish(true) }} onkeydown={trap}>
  <div class="announcement-head">
    <h2 id="announcement-heading">{t('settings.announcements.title')}</h2>
    <button bind:this={headingClose} type="button" aria-label={t('settings.announcements.close')} onclick={() => finish(true)}>×</button>
  </div>
  <div class="announcement-body" bind:this={body}>
    {#each display?.rows ?? [] as item (item.id)}
      <article>
        <h3 translate="no">{item.title}</h3>
        <time datetime={new Date(item.publishedAt).toISOString()}>{formatDate(item.publishedAt)}</time>
        <p translate="no">{item.body}</p>
        {#if item.kind === 'update'}<button type="button" disabled>{t('settings.announcements.updateUnavailable')}</button>{/if}
      </article>
    {/each}
  </div>
  <div class="announcement-actions">
    <button bind:this={acknowledge} type="button" onclick={() => finish(true)}>{t('settings.announcements.acknowledge')}</button>
  </div>
</dialog>

<style>
  dialog { box-sizing: border-box; width: min(580px, calc(100vw - 32px)); max-height: 80vh; padding: 0; overflow: auto;
    border: 1px solid var(--line); border-radius: 14px; background: var(--panel); color: var(--text);
    box-shadow: 0 24px 90px var(--dialog-shadow); }
  dialog::backdrop { background: var(--shadow); backdrop-filter: blur(4px); }
  .announcement-head { display: flex; align-items: center; justify-content: space-between; padding: 18px 24px;
    border-bottom: 1px solid var(--line); gap: 12px; }
  h2 { font-size: 18px; margin: 0; overflow-wrap: anywhere; }
  .announcement-body { padding: 0 24px; overflow: auto; max-height: 52vh; }
  article { padding: 20px 0; border-bottom: 1px solid var(--line); overflow-wrap: anywhere; }
  h3 { margin: 0 0 8px; font-size: 20px; }
  time { opacity: .6; font-size: 12px; }
  p { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.8; }
  .announcement-actions { display: flex; justify-content: flex-end; padding: 16px 24px; gap: 12px; }
  button { white-space: normal; overflow-wrap: anywhere; }
</style>
