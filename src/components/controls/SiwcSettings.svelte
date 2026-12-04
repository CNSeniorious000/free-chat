<script lang="ts">
  import type { ChangeEventHandler } from 'svelte/elements'

  import { onMount, untrack } from 'svelte'

  import { currentSiwcScope, isHostedSiwc, requireSiwcResponse, saveSiwcModel, selectSiwcCatalogModel, siwcChatStorageKey } from '@/utils/siwc'

  interface Account {
    id: string;
    label: string;
    connected: boolean;
  }

  interface Device {
    userCode: string;
    interval: number;
    deadline: number;
  }

  const accountNotices = {
    'connected': '已连接 ChatGPT。',
    'denied': '未授权 ChatGPT 订阅用量。',
    'disconnected': '已断开连接。你也可在 ChatGPT 设置中撤销授权。',
    'platform-revocation-unconfirmed': '已在本地断开，但 Platform 未确认清理；请稍后从 ChatGPT 设置撤销授权。',
    'local-revocation-unconfirmed': '已在本机退出，远端撤销未确认。请在 ChatGPT 设置中断开此应用。',
  }

  const { show }: { show: boolean } = $props()

  let accounts = $state<Account[]>([])
  let activeAccountId = $state<string>()
  const activeAccount = $derived(accounts.find(account => account.id === activeAccountId))
  let models = $state<{ id: string; name: string }[]>([])
  let model = $state('')
  let busy = $state(false)
  let ready = $state(false)
  let notice = $state('')
  let problem = $state('')
  let device = $state<Device>()
  let copyStatus = $state<'copying' | 'copied' | 'failed'>()
  const hosted = isHostedSiwc()
  const lifetime = new AbortController()
  let pollTimer: ReturnType<typeof setTimeout> | undefined
  let copyTimer: ReturnType<typeof setTimeout> | undefined
  let polling: AbortController | undefined

  const handleModelChange: ChangeEventHandler<HTMLSelectElement> = ({ currentTarget }) => {
    const value = currentTarget.value
    try {
      saveSiwcModel(value)
      model = value
      problem = ''
    } catch {
      currentTarget.value = model
      problem = '无法保存模型选择。'
    }
  }

  async function refreshAccounts() {
    const status = await requireSiwcResponse(await fetch('/api/siwc', { cache: 'no-store', signal: lifetime.signal }))
    const result = await status.json() as { accounts: Account[]; activeAccountId?: string }
    if (lifetime.signal.aborted) return
    accounts = result.accounts
    activeAccountId = result.activeAccountId
    ready = true
  }

  async function refresh() {
    await refreshAccounts()
    if (lifetime.signal.aborted) return
    models = []
    if (accounts.some(account => account.id === activeAccountId && account.connected)) {
      const query = new URLSearchParams({ accountScope: currentSiwcScope() ?? 'none' })
      const catalog = await requireSiwcResponse(await fetch(`/api/siwc/chat?${query}`, { cache: 'no-store', signal: lifetime.signal }))
      const result = await catalog.json()
      if (lifetime.signal.aborted) return
      models = result.models
      const selection = selectSiwcCatalogModel(models)
      model = selection.model
      problem = selection.problem ?? ''
      if (!models.length) await refreshAccounts()
    }
  }

  async function sendAction(action: 'login' | 'logout' | 'select' | 'poll', accountId?: string, signal = lifetime.signal) {
    return requireSiwcResponse(await fetch('/api/siwc', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action, accountId }),
      signal,
    }))
  }

  function clearDevice() {
    device = undefined
    clearTimeout(copyTimer)
    copyStatus = undefined
  }

  function stopPolling() {
    clearTimeout(pollTimer)
    polling?.abort()
    polling = undefined
    clearDevice()
  }

  async function copyDeviceCode() {
    const challenge = device
    if (!challenge || copyStatus === 'copying') return
    clearTimeout(copyTimer)
    copyStatus = 'copying'
    try {
      await navigator.clipboard.writeText(challenge.userCode)
      if (device !== challenge) return
      copyStatus = 'copied'
      copyTimer = setTimeout(() => { copyStatus = undefined }, 1500)
    } catch {
      if (device === challenge) copyStatus = 'failed'
    }
  }

  function reloadWithSettings(result?: keyof typeof accountNotices) {
    const url = new URL(window.location.href)
    url.searchParams.set('provider-settings', '1')
    if (result) url.searchParams.set('siwc', result)
    else url.searchParams.delete('siwc')
    window.location.replace(url)
  }

  function schedulePoll(challenge: Device, controller: AbortController, interval = challenge.interval) {
    const remaining = Math.max(0, challenge.deadline - performance.now())
    pollTimer = setTimeout(() => void pollDevice(challenge, controller), Math.min(interval * 1000, remaining))
  }

  async function pollDevice(challenge: Device, controller: AbortController) {
    if (controller.signal.aborted) return
    if (challenge.deadline <= performance.now()) {
      stopPolling()
      notice = '设备代码已过期，请重试。'
      return
    }

    try {
      const response = await sendAction('poll', undefined, controller.signal)
      const { status } = await response.json()
      if (controller.signal.aborted) return
      if (status === 'pending') {
        schedulePoll(challenge, controller, Math.max(challenge.interval, Number(response.headers.get('retry-after')) || 0))
        return
      }
      clearDevice()
      if (status === 'connected') {
        busy = true
        reloadWithSettings('connected')
      } else {
        notice = status === 'expired' ? '设备代码已过期，请重试。' : '未获 ChatGPT 授权。'
      }
    } catch(error) {
      if (controller.signal.aborted) return
      clearDevice()
      problem = error instanceof Error ? error.message : 'ChatGPT 设备登录失败。'
    } finally {
      if (!controller.signal.aborted && !device) {
        polling = undefined
        busy = false
      }
    }
  }

  async function manage(action: 'login' | 'logout' | 'select' | 'cancel', accountId?: string) {
    busy = true
    problem = ''
    if (hosted) notice = ''
    try {
      const response = await sendAction(action === 'cancel' ? 'logout' : action, accountId)
      if (lifetime.signal.aborted) return
      if (action === 'select' && accountId !== activeAccountId) {
        activeAccountId = accountId
        models = []
      }
      const result = await response.json()
      if (lifetime.signal.aborted) return
      if (action === 'login') {
        if (hosted) {
          const { userCode, interval, expiresInMs } = result.device
          const challenge = { userCode, interval, deadline: performance.now() + expiresInMs }
          device = challenge
          polling = new AbortController()
          schedulePoll(challenge, polling)
        } else {
          window.location.assign(result.url)
        }
      } else {
        if (action === 'cancel') {
          notice = '已取消登录。'
          await refresh()
        } else {
          let reloadNotice: keyof typeof accountNotices | undefined
          if (action === 'logout')
            reloadNotice = hosted
              ? result.revoked === false ? 'platform-revocation-unconfirmed' : 'disconnected'
              : result.revoked === false ? 'local-revocation-unconfirmed' : undefined
          reloadWithSettings(reloadNotice)
        }
      }
    } catch(error) {
      if (!lifetime.signal.aborted) problem = error instanceof Error ? error.message : 'ChatGPT 账号操作失败。'
    } finally {
      busy = false
    }
  }

  const handleAccountChange: ChangeEventHandler<HTMLSelectElement> = ({ currentTarget }) => {
    const account = accounts.find(entry => entry.id === currentTarget.value)
    currentTarget.value = activeAccountId ?? ''
    if (account) void manage(account.connected ? 'select' : 'login', account.id)
  }

  async function refreshOnOpen() {
    if (busy || device) return
    busy = true
    problem = ''
    try {
      await refresh()
    } catch(error) {
      if (!lifetime.signal.aborted) problem = error instanceof Error ? error.message : String(error)
    } finally {
      busy = false
    }
  }

  $effect(() => {
    if (show) untrack(() => void refreshOnOpen())
  })

  onMount(() => {
    const url = new URL(window.location.href)
    const result = url.searchParams.get('siwc')
    if (result) {
      notice = Object.hasOwn(accountNotices, result)
        ? accountNotices[result as keyof typeof accountNotices]
        : 'ChatGPT 登录未完成，请重试。'
      url.searchParams.delete('siwc')
      window.history.replaceState(null, '', url)
    }
    const syncModel = () => {
      const saved = localStorage.getItem(siwcChatStorageKey('model'))
      if (saved && models.some(entry => entry.id === saved)) model = saved
    }
    document.addEventListener('siwc-model-change', syncModel)
    return () => {
      lifetime.abort()
      stopPolling()
      document.removeEventListener('siwc-model-change', syncModel)
    }
  })
</script>

<div class="flex items-start justify-between gap-3">
  <div class="min-w-0 flex items-start gap-2">
    <span class="i-ph-chat-circle-dots-fill mt-0.5 shrink-0 text-base op-55"></span>
    <div class="min-w-0">
      <p class="text-sm">{activeAccount?.connected ? '使用 ChatGPT 订阅额度' : '登录后可使用 ChatGPT 订阅额度'}</p>
      <p class="mt-0.5 text-xs op-55">凭证只在服务端保存，不会显示在浏览器。</p>
    </div>
  </div>
  <a class="shrink-0 text-xs underline-offset-2 op-55 hover:underline" href="https://chatgpt.com/settings/usage" target="_blank" rel="noreferrer">管理用量</a>
</div>
{#if notice}<p class="rounded-md bg-$c-fg-5 px-2.5 py-1.5 text-xs op-80" role="status">{notice}</p>{/if}
{#if problem}<p class="rounded-md bg-red/10 px-2.5 py-1.5 text-xs text-red" role="alert">{problem}</p>{/if}
{#if !ready && busy}
  <div class="flex items-center gap-2 rounded-md bg-$c-fg-5 px-2.5 py-2 text-sm op-70" role="status">
    <span class="i-svg-spinners-ring-resize shrink-0 text-base"></span>
    <span>正在读取 ChatGPT 账号…</span>
  </div>
{/if}
{#if ready}
  {#if !hosted && accounts.length}
    <label class="flex items-center gap-2 text-sm">
      <span class="w-12 shrink-0 text-xs op-55">账号</span>
      <select class="min-w-0 flex-1 rounded-md bg-$c-fg-5 px-2 py-1.5 outline-none transition-colors hover:bg-$c-fg-10 disabled:op-50 focus-visible:ring-(2 $c-fg-70)" value={activeAccountId ?? ''} disabled={busy} onchange={handleAccountChange}>
        {#if !activeAccountId}<option value="" disabled>选择账号</option>{/if}
        {#each accounts as account (account.id)}
          <option value={account.id}>{account.label}{account.connected ? '' : ' · 已退出'}</option>
        {/each}
      </select>
    </label>
  {/if}
  {#if models.length}
    <label class="flex items-center gap-2 text-sm">
      <span class="w-12 shrink-0 text-xs op-55">模型</span>
      <select class="min-w-0 flex-1 rounded-md bg-$c-fg-5 px-2 py-1.5 outline-none transition-colors hover:bg-$c-fg-10 disabled:op-50 focus-visible:ring-(2 $c-fg-70)" value={model} onchange={handleModelChange} disabled={busy}>
        {#if !model}<option value="" disabled>选择模型</option>{/if}
        {#each models as entry (entry.id)}
          <option value={entry.id}>{entry.name}</option>
        {/each}
      </select>
    </label>
  {/if}
  {#if activeAccount?.connected}
    <div class="flex flex-wrap items-center gap-2 pt-0.5">
      <span class="mr-auto flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-300">
        <span class="i-ph-check-circle-fill text-sm"></span>
        已连接
      </span>
      <button type="button" class="rounded-md bg-$c-fg-5 px-2.5 py-1.5 text-sm transition-colors hover:bg-$c-fg-10 disabled:op-50" disabled={busy} onclick={() => manage('logout', activeAccount?.id)}>退出</button>
      {#if !hosted}<button type="button" class="rounded-md bg-$c-fg-5 px-2.5 py-1.5 text-sm transition-colors hover:bg-$c-fg-10 disabled:op-50" disabled={busy} onclick={() => manage('login')}>添加账号</button>{/if}
    </div>
  {:else if device}
    <div class="rounded-md bg-$c-fg-5 p-2.5">
      <p class="text-xs op-55">在 OpenAI 验证页输入设备代码</p>
      <div class="mt-1.5 flex flex-wrap items-center gap-2">
        <code class="select-all rounded bg-$c-bg px-2 py-1 text-base tracking-widest font-mono">{device.userCode}</code>
        <button type="button" class="rounded-md bg-$c-bg px-2 py-1 text-xs text-$c-fg-80 transition-colors hover:bg-$c-fg-10 disabled:op-50" title="复制设备代码" aria-disabled={copyStatus === 'copying'} onclick={() => void copyDeviceCode()}>{copyStatus === 'copied' ? '已复制' : '复制代码'}</button>
        <span class="sr-only" role="status">{copyStatus === 'copied' ? '已复制设备代码。' : ''}</span>
      </div>
      {#if copyStatus === 'failed'}<p class="mt-1 text-xs text-red" role="alert">复制失败，请手动选择设备代码。</p>{/if}
    </div>
    <div class="flex flex-wrap gap-2">
      <a class="rounded-md bg-$c-fg px-2.5 py-1.5 text-sm text-$c-bg transition-opacity hover:op-85" href="https://auth.openai.com/codex/device" target="_blank" rel="noopener noreferrer">打开 OpenAI 验证页</a>
      <button type="button" class="rounded-md bg-$c-fg-5 px-2.5 py-1.5 text-sm transition-colors hover:bg-$c-fg-10" onclick={() => { stopPolling(); void manage('cancel') }}>取消</button>
    </div>
  {:else}
    <button type="button" data-oai-siwc-button="" class="w-full rounded-md bg-$c-fg px-3 py-2 text-sm text-$c-bg transition-opacity disabled:op-50 hover:op-85" disabled={busy} onclick={() => manage('login', activeAccount?.id)}>Continue with ChatGPT</button>
  {/if}
{/if}
