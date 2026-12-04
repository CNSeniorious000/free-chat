<script lang="ts">
  import type { ChangeEventHandler } from 'svelte/elements'

  import { onMount } from 'svelte'

  import { currentSiwcScope, isSiwcEnabled, requireSiwcResponse, siwcChatStorageKey } from '@/utils/siwc'

  interface Model {
    id: string
    name: string
  }

  let models = $state<Model[]>([])
  let model = $state('')
  let problem = $state('')
  const available = $derived(models.length > 0)
  let catalogRequest: AbortController | undefined

  function saveModel(value: string) {
    if (value) localStorage.setItem(siwcChatStorageKey('model'), value)
    else localStorage.removeItem(siwcChatStorageKey('model'))
    model = value
    document.dispatchEvent(new Event('siwc-model-change'))
  }

  const handleChange: ChangeEventHandler<HTMLSelectElement> = ({ currentTarget }) => {
    try {
      saveModel(currentTarget.value)
      problem = ''
    } catch {
      currentTarget.value = model
      problem = '无法保存模型选择。'
    }
  }

  async function refresh() {
    catalogRequest?.abort()
    problem = ''
    if (!isSiwcEnabled()) {
      models = []
      return
    }
    const request = new AbortController()
    catalogRequest = request
    try {
      const query = new URLSearchParams({ accountScope: currentSiwcScope() ?? 'none' })
      const response = await requireSiwcResponse(await fetch(`/api/siwc/chat?${query}`, { cache: 'no-store', signal: request.signal }))
      const result = await response.json() as { models?: Model[] }
      if (request.signal.aborted || !Array.isArray(result.models)) return
      models = result.models
      const saved = localStorage.getItem(siwcChatStorageKey('model'))
      const selected = models.find(entry => entry.id === saved)?.id ?? models[0]?.id
      if (selected) saveModel(selected)
    } catch {
      if (!request.signal.aborted) {
        models = []
      }
    }
  }

  onMount(() => {
    void refresh()
    const refreshProvider = () => void refresh()
    const syncModel = () => {
      const saved = localStorage.getItem(siwcChatStorageKey('model'))
      if (saved && models.some(entry => entry.id === saved)) model = saved
    }
    document.addEventListener('siwc-provider-change', refreshProvider)
    document.addEventListener('siwc-model-change', syncModel)
    return () => {
      catalogRequest?.abort()
      document.removeEventListener('siwc-provider-change', refreshProvider)
      document.removeEventListener('siwc-model-change', syncModel)
    }
  })
</script>

{#if available}
  <label class="relative max-w-38 min-w-0 items-center gap-1 text-xs hidden sm:flex">
    <span class="sr-only">模型</span>
    <select class="min-w-0 rounded bg-$c-fg-5 px-1.5 py-1 text-xs outline-none focus-visible:ring-(2 $c-fg-70)" value={model} onchange={handleChange}>
      {#each models as entry (entry.id)}
        <option value={entry.id}>{entry.name}</option>
      {/each}
    </select>
    {#if problem}<span class="absolute right-0 top-full z-10 w-max rounded-md bg-$c-bg px-2 py-1 text-red" role="alert">{problem}</span>{/if}
  </label>
{/if}
