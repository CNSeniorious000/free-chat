import { SUGGEST_MODEL } from 'astro:env/client'
import { Allow, parse } from 'partial-json'
import { onCleanup } from 'solid-js'

import type { ChatMessage } from '@/types'

import { getStoredApiKey } from './auth'
import { promplateBaseUrl } from './constants'
import { splitReasoningPart } from './deepseek'
import { responseToAsyncIterator } from './streaming'

function isAsyncGeneratorFunction(obj: any): obj is AsyncGeneratorFunction {
  return obj?.constructor?.name === 'AsyncGeneratorFunction'
}

function createAbortSignal() {
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  return controller.signal
}

class NonRetryableError extends Error {}

function retry(times: number) {
  return function(_target: any, propertyKey: string, descriptor: PropertyDescriptor) {
    const originalMethod = descriptor.value

    if (isAsyncGeneratorFunction(originalMethod)) {
      descriptor.value = async function* (...args: any[]) {
        for (let i = 0; i < times; i++) {
          try {
            yield* originalMethod.apply(this, args)
            return
          } catch(error) {
            if (error instanceof NonRetryableError || (error instanceof Error && error.name === 'AbortError')) throw error
            console.error(`Attempt ${i + 1} failed. Retrying...`, error)
          }
        }
        throw new Error(`Function ${propertyKey} failed after ${times} attempts.`)
      }
    } else {
      descriptor.value = async function(...args: any[]) {
        for (let i = 0; i < times; i++) {
          try {
            return await originalMethod.apply(this, args)
          } catch(error) {
            console.error(`Attempt ${i + 1} failed. Retrying...`, error)
          }
        }
        throw new Error(`Function ${propertyKey} failed after ${times} attempts.`)
      }
    }
    return descriptor
  }
}

class API {
  @retry(3)
  async* iterateTitle(input: string) {
    const apiKey = getStoredApiKey()
    const res = await fetch('/api/title-gen', {
      signal: createAbortSignal(),
      method: 'POST',
      body: input,
      headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {},
    })
    if (!res.ok) throw new Error(await res.text())
    let whole = ''
    for await (const delta of responseToAsyncIterator(res)) {
      whole += delta
      let json = splitReasoningPart(whole)[1]
      if (!json) continue
      if (!json.startsWith('{')) {
        if (json.includes('{'))
          json = json.slice(json.indexOf('{'))
        else
          continue
      }
      const { title }: { title?: string } = parse(json)
      if (title) yield title
    }
  }

  @retry(3)
  async* iterateSuggestion(messages: ChatMessage[], signal: AbortSignal) {
    if (messages.length === 0 || messages.at(-1)?.role === 'user') return

    const res = await fetch(`${promplateBaseUrl}/single/suggest`, {
      signal,
      method: 'PUT',
      body: JSON.stringify({ messages, model: SUGGEST_MODEL }),
      headers: { 'content-type': 'application/json' },
    })
    if (!res.ok) {
      const message = await res.text()
      if (res.status < 500 && res.status !== 408 && res.status !== 429) throw new NonRetryableError(message)
      throw new Error(message)
    }

    let whole = ''

    for await (const delta of responseToAsyncIterator(res)) {
      if (signal.aborted) return
      whole += delta
      const json = splitReasoningPart(whole)[1]
      if (json)
        yield parse(json, Allow.ARR) as string[]
    }
  }

  @retry(3)
  async fetchTranslation(input: string) {
    const res = await fetch(`/api/translate?text=${encodeURIComponent(input)}`)
    if (!res.ok) throw new Error(await res.text())
    return res.text()
  }

  @retry(3)
  async fetchModeration(input: string) {
    const res = await fetch('/api/moderate', { method: 'POST', body: input })
    if (!res.ok) throw new Error(await res.text())
    return await res.json() as { flags: string[], category_scores: Record<string, number> }
  }
}

const api = new API()

export const iterateTitle = api.iterateTitle.bind(api)
export const fetchTranslation = api.fetchTranslation.bind(api)
export const fetchModeration = api.fetchModeration.bind(api)
export const iterateSuggestion = (messages: ChatMessage[]) => api.iterateSuggestion(messages, createAbortSignal())
