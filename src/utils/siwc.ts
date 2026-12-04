import { EventSourceParserStream } from 'eventsource-parser/stream'

import type { ChatMessage, ErrorMessage } from '@/types'

let catalogFallback: { key: string, saved: string | null, model: string } | undefined

export function isHostedSiwc() {
  return typeof document !== 'undefined' && document.documentElement.hasAttribute('data-hosted-codex')
}

export function siwcStorageKey(key: string) {
  return isHostedSiwc() ? `siwc:hosted:${key}` : `siwc:${key}`
}

export function currentSiwcScope() {
  if (typeof document === 'undefined') return
  const scope = document.documentElement.dataset.siwcScope
  return scope && scope !== 'none' && scope !== 'unavailable' ? scope : undefined
}

export function siwcChatStorageKey(key: string) {
  const scope = currentSiwcScope()
  return scope ? `siwc:chat:${scope}:${key}` : siwcStorageKey(key)
}

export function currentSiwcModel() {
  const key = siwcChatStorageKey('model')
  const saved = localStorage.getItem(key)
  return catalogFallback?.key === key && catalogFallback.saved === saved ? catalogFallback.model : saved ?? ''
}

export function saveSiwcModel(model: string) {
  const key = siwcChatStorageKey('model')
  if (model) localStorage.setItem(key, model)
  else localStorage.removeItem(key)
  catalogFallback = undefined
  document.dispatchEvent(new Event('siwc-model-change'))
}

export function selectSiwcCatalogModel(models: { id: string }[]) {
  if (!models.length) return { model: '' }

  const key = siwcChatStorageKey('model')
  const saved = localStorage.getItem(key)
  const model = models.find(entry => entry.id === saved)?.id ?? models[0].id
  if (model === saved) {
    if (catalogFallback?.key === key) {
      catalogFallback = undefined
      document.dispatchEvent(new Event('siwc-model-change'))
    }
    return { model }
  }

  try {
    saveSiwcModel(model)
    return { model }
  } catch {
    catalogFallback = { key, saved, model }
    document.dispatchEvent(new Event('siwc-model-change'))
    return { model, problem: '无法保存模型选择。' }
  }
}

export function isSiwcOrigin() {
  return typeof window !== 'undefined' && (isHostedSiwc() || (window.location.protocol === 'http:' && window.location.hostname === '127.0.0.1'))
}

export function isSiwcEnabled() {
  try {
    return isSiwcOrigin() && localStorage.getItem(siwcStorageKey('enabled')) === 'true'
  } catch {
    return false
  }
}

export class SiwcChatError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message)
    this.name = 'SiwcChatError'
  }
}

export async function requireSiwcResponse(response: Response) {
  if (response.ok) return response
  const result = await response.json().catch(() => undefined) as { error?: ErrorMessage } | undefined
  throw new SiwcChatError(result?.error?.code ?? String(response.status), result?.error?.message ?? 'ChatGPT 请求失败。')
}

export async function* iterateSiwcChat(messages: ChatMessage[], signal: AbortSignal) {
  const response = await requireSiwcResponse(await fetch('/api/siwc/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ messages, model: currentSiwcModel() || undefined, accountScope: currentSiwcScope() ?? 'none' }),
    signal,
  }))
  if (!response.body) throw new SiwcChatError('empty_stream', '模型未返回内容。')

  const reader = response.body.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream()).getReader()
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) throw new SiwcChatError('incomplete_stream', '模型的响应意外中断。')
      const event = JSON.parse(value.data) as { delta?: string, done?: true, error?: ErrorMessage }
      if (event.error) throw new SiwcChatError(event.error.code, event.error.message)
      if (event.done) return
      if (event.delta) yield event.delta
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
