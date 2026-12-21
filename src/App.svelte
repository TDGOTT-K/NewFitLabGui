<script lang="ts">
  import { language, t } from "./lib/settings/language.svelte"
  import identity from './lib/ui/public-identity.json'
  import AppHeader from './lib/ui/AppHeader.svelte'
  import { route } from './lib/router.svelte'
  import Library from './lib/ui/Library.svelte'
  import Workbench from './lib/ui/workbench/Workbench.svelte'
  import Characters from './lib/ui/characters/Characters.svelte'
  import Sandbox from './lib/ui/sandbox/Sandbox.svelte'
  import { onMount, untrack } from 'svelte'
  import type { WorkbenchScroll } from './lib/ui/workbench/pane-scroll'
  import { personalLibrary } from './lib/library/personal.svelte'
  import { workbench } from './lib/workbench/store.svelte'
  import ShareImageDialog from './lib/ui/ShareImageDialog.svelte'
  import { shareImage } from './lib/share/image.svelte'
  import DraftTransitionDialog from './lib/ui/DraftTransitionDialog.svelte'

  let editor = $state<Workbench>()
  let initialRouteReady = $state(false)
  let attachedOwner: string | undefined
  let savedScroll: { owner: string; offsets: WorkbenchScroll } | undefined
  const showEditor = $derived(route.current === 'fitting' && !workbench.editorDeleted)
  $effect.pre(() => {
    const visible = showEditor, owner = workbench.viewOwner
    // Capture while the departing panes are still connected and measurable.
    untrack(() => {
      if (savedScroll?.owner !== owner) savedScroll = undefined
      if (visible) attachedOwner = owner
      else {
        if (editor && attachedOwner === owner && !workbench.editorDeleted) {
          savedScroll = { owner, offsets: editor.readScroll() }
        }
        attachedOwner = undefined
      }
    })
  })
  const scrollFor = (owner: string) => savedScroll?.owner === owner ? savedScroll.offsets : undefined

  onMount(() => {
    const stopComputation = workbench.startComputation()
    const revision = workbench.revision
    let mounted = true
    void personalLibrary.load().then(async loaded => {
      const selected = personalLibrary.fits.find(fit => fit.id === personalLibrary.selectedId)
      if (loaded && selected && await workbench.restoreSelected(selected, revision)) location.hash = '#fitting'
    }).finally(() => { if (mounted) initialRouteReady = true })
    return () => { mounted = false; stopComputation() }
  })

  $effect(() => {
    // Old navigateFitPage refuses to reopen an editor whose Library row was deleted.
    if (route.current === 'fitting' && workbench.editorDeleted) location.hash = '#library'
    document.documentElement.lang = language.current
    const section = route.current === 'library' ? t('shell.library') : route.current === 'characters'
      ? t('shell.characters') : route.current === 'fitting' ? t('shell.fitting') : t('shell.sandbox')
    document.title = t('shell.documentTitle', { application: identity.application, section })
  })
</script>

<AppHeader {initialRouteReady} />
<Library hidden={route.current !== 'library'} />
<Characters hidden={route.current !== 'characters'} />
{#if showEditor}
  <Workbench bind:this={editor} reentryScroll={scrollFor(workbench.viewOwner)} />
{:else if route.current === 'sandbox'}
  <Sandbox />
{/if}
<DraftTransitionDialog />
{#if shareImage.current}
  {#key shareImage.current}
    <ShareImageDialog request={shareImage.current} />
  {/key}
{/if}
