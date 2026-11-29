<script lang="ts">
  import { onMount } from 'svelte'
  import { renderMessage, t } from '../../settings/language.svelte'
  import type { Message } from '../../i18n/keyed/messages'
  import { BUILTIN_AVATARS, type AvatarId, type AvatarReadProblem } from '../../characters/avatars'
  import Portrait from './Portrait.svelte'

  let { selected, problem, onchoose, onclose }: {
    selected?: AvatarId
    problem: AvatarReadProblem | null
    onchoose: (avatar: AvatarId) => Message | null
    onclose: () => void
  } = $props()
  let dialog: HTMLDialogElement
  let error = $state<Message | null>(null)
  let closed = false
  function close() {
    if (closed) return
    closed = true
    if (dialog.open) dialog.close()
    onclose()
  }
  function choose(avatar: AvatarId) {
    if (closed || !dialog.open || problem) return
    error = onchoose(avatar)
    if (!error) close()
  }
  onMount(() => {
    dialog.showModal()
    return () => { closed = true; if (dialog.open) dialog.close() }
  })
</script>

<dialog class="pilot-avatar-dialog" aria-labelledby="avatar-picker-title" bind:this={dialog}
  oncancel={(event) => { event.preventDefault(); close() }} onclose={close}>
  <div class="flow-head"><b id="avatar-picker-title">{t('avatars.title')}</b><button type="button" aria-label={t('workbenchTitle.close')} onclick={close}>×</button></div>
  <div class="avatar-grid">
    {#each BUILTIN_AVATARS as avatar (avatar.id)}
      <button type="button" data-avatar-choice={avatar.id} title={renderMessage(avatar.label)} aria-label={renderMessage(avatar.label)}
        aria-pressed={selected === avatar.id} disabled={!!problem} onclick={() => choose(avatar.id)}>
        <Portrait avatar={avatar.id} /><span>{renderMessage(avatar.label)}</span>
      </button>
    {/each}
  </div>
  <p class="avatar-note">{t('characters.avatarNotice')}</p>
  {#if problem === 'corrupt'}<p role="alert">{t('avatars.corrupt')}</p>
  {:else if problem === 'unavailable'}<p role="alert">{t('avatars.unavailable')}</p>
  {:else if error}<p role="alert">{renderMessage(error)}</p>{/if}
</dialog>

<style>
  /* Frozen style.css 826–827, without the separately scoped upload/reset controls. */
  dialog, dialog :global(*) { box-sizing:border-box; }
  .pilot-avatar-dialog { width:460px; max-width:calc(100vw - 32px); background:var(--panel); color:var(--text); border:1px solid var(--line); padding:16px; }
  .pilot-avatar-dialog::backdrop { background:var(--dialog-backdrop); }
  .flow-head { display:flex; justify-content:space-between; align-items:center; padding:12px 18px; border-bottom:1px solid var(--line); }
  .flow-head b { min-width:0; overflow-wrap:anywhere; }
  button { cursor:pointer; color:inherit; background:transparent; border:1px solid var(--line); padding:7px 11px; font:inherit; }
  button:hover { background:var(--row); border-color:var(--accent); }
  button:disabled { opacity:.35; cursor:default; }
  button:focus-visible { outline:1px solid var(--accent); outline-offset:2px; }
  .avatar-grid { display:grid; grid-template-columns:repeat(4,1fr); gap:8px; margin:16px 0; }
  .avatar-grid button { display:flex; align-items:center; flex-direction:column; gap:6px; padding:10px; color:var(--accent); min-width:0; }
  .avatar-grid :global(svg) { width:40px; height:40px; }
  .avatar-grid span { font-size:12px; max-width:100%; overflow-wrap:anywhere; }
  .avatar-note { font-size:12px; color:var(--muted); }
</style>
