import { OPENAI_API_BASE_URL, OPENAI_API_KEY, UNDICI_UA } from 'astro:env/server'

import { hostedCodexConnectionCookie } from '@/lib/server/codex-platform'

const apiKey = OPENAI_API_KEY
const ua = UNDICI_UA
const FORWARD_HEADERS = ['origin', 'referer', 'cookie', 'user-agent', 'via']

export function getForwardedHeaders(request: Request) {
  const headers: Record<string, string> = {}
  request.headers.forEach((val, key) => (FORWARD_HEADERS.includes(key) || key.startsWith('sec-') || key.startsWith('x-')) && (headers[key] = val))
  if (headers.cookie) {
    const cookies = headers.cookie.split(';').filter(cookie => cookie.split('=', 1)[0].trim() !== hostedCodexConnectionCookie).join(';').trim()
    if (cookies) headers.cookie = cookies
    else delete headers.cookie
  }
  return headers
}

export const getHeaders = (request: Request) => {
  const auth = request.headers.get('Authorization') ?? (apiKey && `Bearer ${apiKey}`)
  const headers = OPENAI_API_BASE_URL ? getForwardedHeaders(request) : {}
  if (auth) headers.Authorization = auth
  if (ua) headers['User-Agent'] = ua
  return headers
}
