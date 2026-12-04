import type { EventSourceMessage } from 'eventsource-parser'

import { EventSourceParserStream } from 'eventsource-parser/stream'

import type { ChatMessage, ErrorMessage } from '@/types'

import { fetchHostedCodex } from './codex-platform'

export interface SiwcChatInput {
  messages: ChatMessage[]
  model?: string
  accountScope: string
}

type ChatEvent = { delta: string } | { done: true } | { error: ErrorMessage }
export type SiwcAccess = { token: string } | { connection: string }
type Upstream = 'Platform' | 'OpenAI'

const siwcBaseUrl = 'https://api.openai.com/v1'
const localUpstreamTimeoutMs = 30_000
const streamHeaders = { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' }
const encoder = new TextEncoder()
const encodeEvent = (event: ChatEvent) => encoder.encode(`data: ${JSON.stringify(event)}\n\n`)

const siwcErrors: Record<string, string> = {
  subscription_sharing_user_not_eligible: '此 ChatGPT 账号或工作区无法使用订阅额度。',
  subscription_sharing_usage_limit_exceeded: '已达到 ChatGPT 订阅使用限制。',
  subscription_sharing_usage_unavailable: '暂时无法查询 ChatGPT 订阅用量，请稍后重试。',
  subscription_sharing_unsupported_capability: 'ChatGPT 订阅不支持当前模型或请求。',
  subscription_sharing_route_not_supported: 'ChatGPT 订阅不支持此接口。',
  subscription_sharing_invalid_user: 'OpenAI 无法验证当前 ChatGPT 账号，请检查登录状态。',
  chatpass_v2_scope_not_authorized: '当前 ChatGPT 授权不允许使用订阅额度，请检查授权。',
  chatpass_v2_invalid_authorization_context: '无法验证当前 ChatGPT 授权，请检查登录状态。',
  subscription_sharing_user_unavailable: '暂时无法获取 ChatGPT 账号信息，请稍后重试。',
  context_length_exceeded: '对话超出所选模型的上下文限制。',
  insufficient_quota: '当前 ChatGPT 账号的额度不足。',
  invalid_api_key: 'OpenAI 未接受当前 ChatGPT 登录凭证。',
  model_not_found: '当前 ChatGPT 账号无法使用所选模型。',
  rate_limit_exceeded: '触发了请求频率限制，请稍后重试。',
  codex_connection_required: 'ChatGPT 连接已失效，请重新登录。',
  codex_connection_unavailable: 'Platform 暂时不可用，请稍后重试。',
  invalid_codex_connection_credentials: 'Platform 连接凭据无效，请检查部署配置。',
  codex_connection_busy: 'ChatGPT 连接正在更新，请稍后重试。',
  codex_authorization_unavailable: 'ChatGPT 登录服务暂时不可用，请稍后重试。',
  codex_models_unavailable: '暂时无法获取可用模型列表，请稍后重试。',
}

export class ChatError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly requestId?: string) {
    super(message)
  }

  get data() {
    return { code: this.code, message: this.message }
  }
}

async function fetchWithHeadersTimeout(input: string, init: RequestInit, signal: AbortSignal) {
  const controller = new AbortController()
  const abort = () => controller.abort(signal.reason)
  if (signal.aborted) abort()
  else signal.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(() => controller.abort(new DOMException('Timed out', 'TimeoutError')), localUpstreamTimeoutMs)
  try {
    return await fetch(input, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

function upstreamError(upstream: Upstream, status: number, code?: unknown, requestId?: string) {
  if (typeof code === 'string' && Object.hasOwn(siwcErrors, code)) return new ChatError(status, code, siwcErrors[code], requestId)

  if (status === 401) return new ChatError(status, 'upstream_unauthorized', upstream === 'Platform' ? 'Platform 未接受当前请求的授权。' : 'OpenAI 未接受当前 ChatGPT 登录或授权，请检查登录状态。', requestId)
  if (status === 403) return new ChatError(status, 'upstream_forbidden', `${upstream} 策略或权限不允许本次请求。`, requestId)
  if (status === 429) return new ChatError(status, 'upstream_rate_limited', '触发了请求频率限制，请稍后重试。', requestId)
  if (status === 503) return new ChatError(status, 'upstream_unavailable', `${upstream} 暂时不可用，请稍后重试。`, requestId)
  return new ChatError(status, 'upstream_error', `${upstream} 未能完成请求。`, requestId)
}

async function fetchUpstream(access: SiwcAccess, path: '/models' | '/responses', signal: AbortSignal, payload?: object) {
  const method = payload ? 'POST' : 'GET'
  const upstream: Upstream = 'connection' in access ? 'Platform' : 'OpenAI'
  let response: Response
  try {
    if ('connection' in access) {
      response = await fetchHostedCodex(access.connection, `/v1${path}`, method, signal, payload)
    } else {
      const headers = new Headers({ Accept: payload ? 'text/event-stream' : 'application/json', Authorization: `Bearer ${access.token}` })
      if (payload) headers.set('Content-Type', 'application/json')
      const url = `${siwcBaseUrl}${path}`
      const init: RequestInit = { method, body: payload ? JSON.stringify(payload) : undefined, headers, redirect: 'error' }
      response = payload
        ? await fetchWithHeadersTimeout(url, init, signal)
        : await fetch(url, { ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(localUpstreamTimeoutMs)]) })
    }
  } catch {
    throw new ChatError(502, 'upstream_unreachable', `无法连接 ${upstream}。`)
  }

  const id = response.headers.get('x-request-id')
  const requestId = id && /^[\w-]{1,128}$/.test(id) ? id : undefined
  if (!response.ok) {
    const failure = await response.json().catch(() => null) as { error?: { code?: unknown } } | null
    throw upstreamError(upstream, response.status, failure?.error?.code, requestId)
  }
  return { response, requestId, upstream }
}

export async function listSiwcModels(access: SiwcAccess | undefined, signal: AbortSignal) {
  if (!access) return []

  const { response, requestId } = await fetchUpstream(access, '/models', signal)
  const catalog: unknown = await response.json().catch((error: unknown) => {
    if (error instanceof DOMException && error.name === 'TimeoutError')
      throw new ChatError(504, 'catalog_timeout', '读取 ChatGPT 模型列表超时，请重试。', requestId)
    return null
  })
  if ('connection' in access) {
    const result = catalog as { data?: { id?: unknown, name?: unknown }[] } | null
    if (!Array.isArray(result?.data)) throw new ChatError(502, 'invalid_catalog', 'Platform 未返回可用的模型列表。', requestId)
    return result.data.flatMap(model => typeof model?.id === 'string' && model.id
      ? [{ id: model.id, name: typeof model.name === 'string' && model.name ? model.name : model.id }]
      : [])
  }
  const result = catalog as { models?: { visibility?: unknown, slug?: unknown, display_name?: unknown }[] } | null
  if (!Array.isArray(result?.models)) throw new ChatError(502, 'invalid_catalog', 'OpenAI 未返回可用的模型列表。', requestId)

  return result.models.flatMap(model => model?.visibility === 'list' && typeof model.slug === 'string' && model.slug
    ? [{ id: model.slug, name: typeof model.display_name === 'string' && model.display_name ? model.display_name : model.slug }]
    : [])
}

function readUpstreamEvent({ data, event }: EventSourceMessage, upstream: Upstream): ChatEvent | undefined {
  if (data === '[DONE]') return

  const chunk = JSON.parse(data) as {
    type?: string
    delta?: unknown
    code?: unknown
    error?: { code?: unknown }
    response?: { error?: { code?: unknown } }
  }
  const type = chunk.type ?? event
  if (chunk.error || type === 'error' || type === 'response.failed')
    throw upstreamError(upstream, 502, chunk.error?.code ?? chunk.response?.error?.code ?? chunk.code)
  if (type === 'response.completed') return { done: true }
  if (type === 'response.incomplete') throw new ChatError(502, 'incomplete_response', '模型未完成回复。')
  if ((type === 'response.output_text.delta' || type === 'response.refusal.delta') && typeof chunk.delta === 'string') return { delta: chunk.delta }
}

export async function streamSiwcChat(access: SiwcAccess | undefined, chat: SiwcChatInput, signal: AbortSignal) {
  if (!access) throw new ChatError(401, 'sign_in_required', '请登录 ChatGPT 并授权使用订阅额度。')
  const model = chat.model ?? (await listSiwcModels(access, signal))[0]?.id
  if (!model) throw new ChatError(403, 'no_models', '此 ChatGPT 账号没有可用模型。')

  const input = chat.messages.map(({ role, content }) => ({ role: role === 'system' ? 'developer' : role, content }))
  const { response, requestId, upstream } = await fetchUpstream(access, '/responses', signal, { model, input, store: false, stream: true })
  if (!response.body) throw new ChatError(502, 'missing_stream', `${upstream} 未返回回复流。`, requestId)

  const reader = response.body.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream({ maxBufferSize: 1024 * 1024 })).getReader()
  const cancel = () => reader.cancel().catch(() => {})
  let cancelled = false
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        while (true) {
          const { value, done } = await reader.read()
          if (cancelled) return
          if (done) throw new ChatError(502, 'missing_completion', '回复流在确认完成前中断。')
          const event = readUpstreamEvent(value, upstream)
          if (!event) continue
          controller.enqueue(encodeEvent(event))
          if ('done' in event) {
            controller.close()
            void cancel()
          }
          return
        }
      } catch(error) {
        if (cancelled) return
        if (!signal.aborted) controller.enqueue(encodeEvent({ error: error instanceof ChatError ? error.data : { code: 'stream_interrupted', message: `${upstream} 回复流中断。` } }))
        controller.close()
        void cancel()
      }
    },
    cancel() {
      cancelled = true
      return cancel()
    },
  })

  const headers = new Headers(streamHeaders)
  if (requestId) headers.set('X-Request-Id', requestId)
  return new Response(stream, { headers })
}
