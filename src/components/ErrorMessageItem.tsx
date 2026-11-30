import { createSignal, onMount } from 'solid-js'

import type { ErrorMessage } from '@/types'

import { fetchTranslation } from '@/utils/misc'

import IconRefresh from './icons/Refresh'

interface Props {
  data: ErrorMessage
  onRetry?: () => void
}

export default ({ data, onRetry }: Props) => {
  const [title, setTitle] = createSignal(data.code.startsWith('siwc:') ? 'ChatGPT' : data.code)
  const [description, setDescription] = createSignal(data.message)

  onMount(() => {
    if (data.code.startsWith('siwc:')) return
    fetchTranslation(data.code).then(setTitle).catch(() => {})
    fetchTranslation(data.message).then(setDescription).catch(() => {})
  })

  return (
    <div class="my-4 border border-red/50 bg-red/10 px-4 py-3">
      {data.code && <div class="mb-1 text-red">{title()}</div>}
      <div class="text-sm text-red op-70">{description()}</div>
      {data.code === 'siwc:subscription_sharing_usage_limit_exceeded' && (
        <a class="text-sm underline" href="https://chatgpt.com/settings/usage" target="_blank" rel="noreferrer">管理 ChatGPT 用量</a>
      )}
      {onRetry && (
        <div class="mb-2 fie px-3">
          <div onClick={onRetry} class="gpt-retry-btn text-red ring-red/65 hover:bg-red/10 <sm:ring-red/40">
            <IconRefresh />
            <span>重新生成</span>
          </div>
        </div>
      )}
    </div>
  )
}
