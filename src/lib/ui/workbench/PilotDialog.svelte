<script lang="ts">
  import { t } from '../../settings/language.svelte'
  import { ALL_FIVE, NO_SKILLS } from '../../engine/types'
  import { ALL_FIVE_NAME, NO_SKILLS_NAME, readCharacters, type GuiCharacter } from '../../characters/model'
  import { sameDraftValue } from '../../workbench/draft-values'
  import { workbench } from '../../workbench/store.svelte'

  let { open = $bindable(false) }: { open?: boolean } = $props()
  let dialog: HTMLDialogElement
  let people = $state<GuiCharacter[]>([])
  let problem = $state<'corrupt' | 'unavailable' | null>(null)
  let search = $state('')
  let busy = $state(false)
  const storage = { getItem: (key: string) => localStorage.getItem(key), setItem: (key: string, value: string) => localStorage.setItem(key, value) }
  const name = (person: GuiCharacter) => person.id === 'all5' ? t('characters.allFive') : person.id === 'none' ? t('characters.none') : person.name
  const visible = $derived(people.filter(person => name(person).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())))
  $effect(() => {
    if (open) {
      // Read only this GUI's independent character library, and only on explicit open.
      const loaded = readCharacters(storage)
      people = [
        { id: 'all5', name: ALL_FIVE_NAME, folder: 'default', profile: ALL_FIVE },
        { id: 'none', name: NO_SKILLS_NAME, folder: 'default', profile: NO_SKILLS },
        ...('data' in loaded ? loaded.data.characters : []),
      ]
      problem = 'data' in loaded ? null : loaded.status
      search = ''; dialog.showModal()
    } else dialog?.close()
  })
  async function choose(person: GuiCharacter) {
    busy = true
    try { await workbench.selectCharacter(person); open = false }
    finally { busy = false }
  }
</script>

<dialog id="pilot-dialog" bind:this={dialog} aria-labelledby="pilot-title" onclose={() => { open = false }} oncancel={event => { if (busy) event.preventDefault() }}>
  <div class="heading"><b id="pilot-title">{t('pilotSelection.title')}</b><button disabled={busy} aria-label={t('workbenchTitle.close')} onclick={() => { open = false }}>×</button></div>
  <p>{t('pilotSelection.snapshot')}</p>
  <p class="current" translate="no">{workbench.fit.characterName}</p>
  {#if problem}<p role="alert">{problem === 'corrupt' ? t('characters.libraryCorrupt') : t('characters.libraryUnavailable')}</p>{/if}
  {#if workbench.fitting.share}<p role="status">{t('personal.importImmutable')}</p>{/if}
  <input aria-label={t('characters.searchCharacters')} placeholder={t('characters.searchRoster')} bind:value={search} />
  <div class="choices" role="group" aria-label={t('workbenchTitle.pilot')}>
    {#each visible as person (person.id)}
      <button data-pilot-id={person.id} disabled={busy || !!workbench.fitting.share}
        aria-pressed={workbench.fit.characterId === person.id && sameDraftValue(workbench.input.skills, person.profile)} onclick={() => choose(person)}>
        <span translate={person.id === 'all5' || person.id === 'none' ? 'yes' : 'no'}>{name(person)}</span>
        <small>{t('pilotSelection.local')}</small>
      </button>
    {:else}<p>{t('pilotSelection.empty')}</p>{/each}
  </div>
  <button disabled={busy} onclick={() => { open = false }}>{t('workbenchTitle.cancel')}</button>
</dialog>

<style>
  dialog { width: 520px; max-width: calc(100vw - 30px); max-height: 85vh; padding: 18px; border: 1px solid var(--accent); background: var(--panel); color: var(--text); box-shadow: 0 18px 60px var(--shadow); }
  dialog::backdrop { background: var(--dialog-backdrop); }
  .heading { display: flex; gap: 12px; align-items: center; justify-content: space-between; }
  .heading button { font-size: 22px; }
  p, button, small { overflow-wrap: anywhere; }
  p, input { font-size: 12px; }
  input { width: 100%; margin: 8px 0; }
  .current, small { color: var(--muted); }
  .choices { display: flex; flex-direction: column; gap: 6px; margin: 8px 0 16px; }
  .choices button { text-align: left; padding: 10px; min-width: 0; }
  .choices button[aria-pressed=true] { border-color: var(--accent); }
  small { display: block; font-size: 11px; margin-top: 4px; }
</style>
