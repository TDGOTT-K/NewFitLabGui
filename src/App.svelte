<script lang="ts">
  import { language, t } from "./lib/settings/language.svelte"
  import identity from './lib/ui/public-identity.json'
  import AppHeader from './lib/ui/AppHeader.svelte'
  import { route } from './lib/router.svelte'
  import Library from './lib/ui/Library.svelte'
  import Workbench from './lib/ui/workbench/Workbench.svelte'
  import Characters from './lib/ui/characters/Characters.svelte'
  import Sandbox from './lib/ui/sandbox/Sandbox.svelte'
  import { onMount } from 'svelte'
  import { personalLibrary } from './lib/library/personal.svelte'
  import { workbench } from './lib/workbench/store.svelte'
  import DraftTransitionDialog from './lib/ui/DraftTransitionDialog.svelte'

  onMount(() => {
    const stopComputation = workbench.startComputation()
    const revision = workbench.revision
    void personalLibrary.load().then(async loaded => {
      const selected = personalLibrary.fits.find(fit => fit.id === personalLibrary.selectedId)
      if (loaded && selected && await workbench.restoreSelected(selected, revision)) location.hash = '#fitting'
    })
    return stopComputation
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

<AppHeader />
<Library hidden={route.current !== 'library'} />
<Characters hidden={route.current !== 'characters'} />
{#if route.current === 'fitting' && !workbench.editorDeleted}
  <Workbench />
{:else if route.current === 'sandbox'}
  <Sandbox />
{/if}
<DraftTransitionDialog />
