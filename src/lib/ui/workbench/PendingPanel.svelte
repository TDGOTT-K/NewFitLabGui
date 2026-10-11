<script lang="ts">
  import { language } from '../../settings/language.svelte'
  let { title, description }: { title: string; description: string } = $props()
</script>

<div class="panel-title">{language.text(title)}</div>
<p>{language.text(description)}</p>

<style>
  .panel-title { padding: 13px 16px; border-bottom: 1px solid var(--line); font-weight: 600; letter-spacing: 1px; }
  p { padding: 0 16px; color: var(--muted); font-size: 11px; }
</style>
