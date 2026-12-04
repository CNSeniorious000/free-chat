import type { APIRoute } from 'astro'

import { OPENAI_API_BASE_URL } from 'astro:env/server'

import { getForwardedHeaders } from '@/utils/header'

const baseUrl = OPENAI_API_BASE_URL.trim().replace(/\/$/, '')

export const POST: APIRoute = async({ request }) => {
  const input = await request.text()

  const headers = {
    ...(baseUrl ? getForwardedHeaders(request) : {}),
    'Content-Type': 'application/json',
    'Authorization': request.headers.get('Authorization') ?? '',
  }

  const body = JSON.stringify({ model: 'text-moderation-latest', input })

  const response = await fetch(`${baseUrl}/v1/moderations`, { method: 'POST', headers, body }).catch((err: Error) => {
    console.error(err)

    return new Response(JSON.stringify({
      error: {
        code: err.name,
        message: err.message,
      },
    }), { status: 500 })
  })

  if (!response.ok) return response

  const { results: [{ categories, category_scores }] } = await response.json()

  const flags = Object.keys(categories).filter(key => categories[key])

  return new Response(JSON.stringify({ flags, scores: category_scores }), { headers: { 'content-type': 'application/json' } })
}
