<script module lang="ts">
  import { PUBLIC_DEFAULT_MODEL } from 'astro:env/client'

  import { persistedState } from '../../utils/persisted.svelte.ts'

  type Model = 'deepseek-flash' | 'mimo-v2.6-pro' | 'mimo-v2.6-flash' | 'k3.1-pro' | 'stealth/tinsel-alpha' | 'particle-ai/particle-1:free' | 'nvidia/nemotron-3.5-super-vl:free' | 'nvidia/nemotron-3-ultra-550b-a55b:free' | 'recursive/flint-v1.1:free'

  const defaultModel = PUBLIC_DEFAULT_MODEL as Model

  function asIs(value: string) {
    return value as Model
  }

  export const model = persistedState('model', defaultModel, { syncTabs: false, serializer: { parse: asIs, stringify: asIs } })
</script>

<script lang="ts">
  import { trackEvent } from '@/utils/track'

  import { ripple } from '../../utils/ripple'

  interface Props {
    id: Model;
    name: string;
    title?: string;
  }

  const { id, name, title }: Props = $props()

  function choose() {
    model.current = id
    trackEvent('model', { model: id })
  }
</script>

<input tabindex="-1" type="radio" name="model" {id} class="sr-only" onselect={choose} checked={model.current === id} />

<button use:ripple={{ color: 'var(--c-fg)' }} onclick={choose} class="cursor-auto text-left">
  <h4>{name}</h4>
  {#if title}<h5>{title}</h5>{/if}
</button>

<style>
  h4 {
    --uno: rounded-sm text-xs tracking-widest font-mono uppercase op-50;
  }

  h5 {
    --uno: truncate text-3.1 line-height-1.4em -translate-y-0.5;
  }

  button {
    --uno: w-full flex flex-col gap-0.5 rounded bg-$c-fg-5 p-1.5 outline-none ring-($c-fg inset) transition-all duration-100 ease-out active:scale-97 @hover:(bg-$c-fg-15 ring-1.2) focus-visible:ring-1.2;
  }

  :checked + button {
    --uno: \!bg-$c-fg text-$c-bg @hover:op-80;
  }

  button > :global(.ripple) {
    --uno: op-15;
  }

  :checked + button > :global(.ripple) {
    --ripple-color: var(--c-bg);
  }
</style>
