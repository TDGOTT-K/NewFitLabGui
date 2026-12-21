<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import { language, languages, t, renderMessage } from '../settings/language.svelte'
  import type { Message } from '../i18n/keyed/messages'
  import { shareImage, type ImageRequest } from '../share/image.svelte'
  import { imageFilename, type ImageOptions, type RenderImage } from '../share/image'

  let { request: initial }: { request: ImageRequest } = $props()
  // The keyed instance owns this specific request, even when the parent
  // clears or replaces its current value during native dismissal.
  const request = untrack(() => initial)
  let dialog: HTMLDialogElement
  let output = $state(untrack(() => language.current))
  let details = $state(true), cargo = $state(true), notes = $state(true)
  let status = $state.raw<Message>({ key: 'shareImage.calculating', params: {} } satisfies Message)
  let draw = $state.raw<RenderImage>()
  let preview = $state('')
  let ready = $state.raw<Blob>()
  let version = 0, delivery = 0
  function supportsPngCopy() {
    try {
      return typeof ClipboardItem !== 'undefined' && typeof navigator.clipboard?.write === 'function' &&
        (!ClipboardItem.supports || ClipboardItem.supports('image/png'))
    } catch { return false }
  }
  const canCopy = supportsPngCopy()

  function current(id: number) {
    return id === version && dialog?.open && shareImage.current === request && request.owns()
  }
  function dismiss() {
    version++
    if (shareImage.current === request) shareImage.current = null
    // Native dismissal returns focus to the connected opener synchronously.
    // The later close notification must not refocus it over a newer dialog.
    if (dialog?.open && request.owns()) dialog.close()
  }
  $effect(() => {
    if (!request.owns()) untrack(dismiss)
  })
  onMount(() => {
    if (!request.owns()) return
    dialog.showModal()
    const id = version
    void request.prepare().then(result => {
      if (!current(id)) return
      if (typeof result === 'function') draw = result
      else status = result
    }).catch(() => {
      if (current(id)) status = { key: 'shareImage.calculationFailed', params: {} } satisfies Message
    })
    return () => {
      version++
      if (preview) URL.revokeObjectURL(preview)
      if (shareImage.current === request) shareImage.current = null
    }
  })

  $effect(() => {
    const render = draw, options = { language: output, details, cargo, notes }
    if (render) untrack(() => { void generate(render, options) })
  })
  async function generate(render: RenderImage, options: ImageOptions) {
    const id = ++version
    ready = undefined
    status = { key: 'shareImage.generating', params: {} } satisfies Message
    try {
      const { canvas, missingIcons } = await render(options)
      if (!current(id)) return
      const { width, height } = canvas
      if (height > 30000) {
        status = { key: 'shareImage.tooTall', params: {} } satisfies Message
        return
      }
      if (width !== 1080 || !height || !Number.isSafeInteger(missingIcons) || missingIcons < 0) throw new Error()
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
      if (!current(id)) return
      if (!blob?.size || blob.type !== 'image/png') throw new Error()
      const next = URL.createObjectURL(blob)
      if (preview) URL.revokeObjectURL(preview)
      preview = next
      ready = blob
      status = { key: 'shareImage.ready', params: { width, height, bytes: blob.size, missing: missingIcons } } satisfies Message
    } catch {
      if (current(id)) status = { key: 'shareImage.failed', params: {} } satisfies Message
    }
  }
  async function copy() {
    if (!ready || !canCopy || !current(version)) return
    const id = version, attempt = ++delivery
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': ready })])
      if (current(id) && delivery === attempt) status = { key: 'shareImage.copied', params: {} } satisfies Message
    } catch {
      if (current(id) && delivery === attempt) status = { key: 'shareImage.fallback', params: {} } satisfies Message
    }
  }
  function download() {
    if (!ready || !current(version)) return
    delivery++
    const link = document.createElement('a')
    link.href = preview
    link.download = imageFilename(request.name)
    try {
      link.click()
      status = { key: 'shareImage.handoff', params: {} } satisfies Message
    } catch {
      status = { key: 'shareImage.downloadFailed', params: {} } satisfies Message
    }
  }
</script>

<dialog class="share-dialog share-image-dialog" bind:this={dialog} aria-labelledby="share-image-title"
  oncancel={event => { event.preventDefault(); dismiss() }} onclose={dismiss}>
  <div class="flow-head">
    <b id="share-image-title">{t('shareImage.title')}</b>
    <button aria-label={t('shareImage.close')} onclick={dismiss}>×</button>
  </div>
  <div class="share-options">
    <label>{t('shareImage.language')}
      <select bind:value={output}>
        {#each Object.entries(languages) as [code, name]}<option value={code}>{name}</option>{/each}
      </select>
    </label>
    <label><input type="checkbox" bind:checked={details} />{t('shareImage.details')}</label>
    <label><input type="checkbox" bind:checked={cargo} />{t('shareImage.cargo')}</label>
    <label><input type="checkbox" bind:checked={notes} />{t('shareImage.notes')}</label>
  </div>
  <p class="share-status" role="status">{renderMessage(status)}
    {#if ready && !canCopy}<br />{t('shareImage.fallback')}{/if}
  </p>
  <div class="share-preview">
    {#if preview}<img src={preview} alt={t('shareImage.preview')} />{/if}
  </div>
  <div class="share-actions">
    <button disabled={!ready || !canCopy} onclick={copy}>{t('shareImage.copy')}</button>
    <button disabled={!ready} onclick={download}>{t('shareImage.save')}</button>
  </div>
</dialog>

<style>
  .share-dialog { width: min(760px, 94vw); max-width: calc(100vw - 24px); max-height: 94vh; padding: 0; color: var(--text); background: var(--panel); border: 1px solid var(--line); overflow-wrap: anywhere; }
  .share-dialog[open] { display: flex; flex-direction: column; }
  .share-dialog::backdrop { background: var(--dialog-backdrop); }
  .flow-head { display: flex; justify-content: space-between; align-items: center; flex-shrink: 0; padding: 12px 18px; border-bottom: 1px solid var(--line); }
  .share-options, .share-actions { display: flex; gap: 16px; flex-wrap: wrap; padding: 12px 18px; flex-shrink: 0; }
  .share-options label { display: flex; align-items: center; gap: 6px; font-size: 12px; }
  .share-options select { max-width: 100%; }
  .share-status { margin: 0; padding: 6px 18px 12px; color: var(--muted); font-size: 12px; }
  .share-preview { overflow: auto; min-height: 0; background: var(--share-preview); padding: 12px 18px; }
  .share-preview img { display: block; width: 100%; height: auto; }
  .share-actions { border-top: 1px solid var(--line); justify-content: flex-end; }
</style>
