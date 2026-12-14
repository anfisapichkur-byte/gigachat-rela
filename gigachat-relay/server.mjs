import { timingSafeEqual, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'

const PORT = Number(process.env.PORT || 8080)
const OAUTH_URL = 'https://ngw.devices.sberbank.ru:9443/api/v2/oauth'
const COMPLETIONS_URL = 'https://api.giga.chat/v1/chat/completions'
const REQUEST_TIMEOUT_MS = 45_000
const MAX_BODY_BYTES = 300_000

const authKey = process.env.GIGACHAT_AUTH_KEY?.trim()
const relaySecret = process.env.RELAY_SECRET
let tokenCache = null
let tokenRequest = null

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) throw new Error('PORT must be valid')
if (!authKey) throw new Error('GIGACHAT_AUTH_KEY is required')
if (/^Basic\s/i.test(authKey)) {
  throw new Error('GIGACHAT_AUTH_KEY must not include the Basic prefix')
}
if (!relaySecret || relaySecret.length < 32) {
  throw new Error('RELAY_SECRET with at least 32 characters is required')
}

function json(response, status, body) {
  response.writeHead(status, {
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
  })
  response.end(JSON.stringify(body))
}

function authorized(request) {
  const authorization = request.headers.authorization
  if (!authorization?.startsWith('Bearer ')) return false
  const supplied = Buffer.from(authorization.slice(7))
  const expected = Buffer.from(relaySecret)
  return supplied.length === expected.length && timingSafeEqual(supplied, expected)
}

async function readJson(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw new Error('body_too_large')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

function validCompletion(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  if (value.model !== 'GigaChat' || value.stream !== false) return false
  if (!Array.isArray(value.messages) || value.messages.length < 2 || value.messages.length > 4) {
    return false
  }
  if (
    value.messages.some(
      (message) =>
        !message ||
        typeof message !== 'object' ||
        !['system', 'user'].includes(message.role) ||
        typeof message.content !== 'string' ||
        !message.content ||
        message.content.length > 250_000,
    )
  ) {
    return false
  }
  return (
    typeof value.temperature === 'number' &&
    value.temperature >= 0 &&
    value.temperature <= 2 &&
    Number.isInteger(value.max_tokens) &&
    value.max_tokens > 0 &&
    value.max_tokens <= 4000
  )
}

async function getAccessToken() {
  if (tokenCache && tokenCache.expiresAt - 60_000 > Date.now()) return tokenCache.accessToken
  if (tokenRequest) return tokenRequest

  tokenRequest = (async () => {
    const response = await fetch(OAUTH_URL, {
      method: 'POST',
      redirect: 'error',
      headers: {
        Accept: 'application/json',
        Authorization: `Basic ${authKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        RqUID: randomUUID(),
      },
      body: new URLSearchParams({ scope: 'GIGACHAT_API_PERS' }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!response.ok) throw new Error(`oauth_${response.status}`)

    const data = await response.json()
    if (typeof data.access_token !== 'string' || !data.access_token) {
      throw new Error('oauth_invalid_response')
    }
    const receivedExpiry = Number(data.expires_at)
    tokenCache = {
      accessToken: data.access_token,
      expiresAt:
        Number.isFinite(receivedExpiry) && receivedExpiry > Date.now()
          ? receivedExpiry
          : Date.now() + 25 * 60_000,
    }
    return tokenCache.accessToken
  })()

  try {
    return await tokenRequest
  } finally {
    tokenRequest = null
  }
}

async function requestCompletion(body, mayRetry = true) {
  const accessToken = await getAccessToken()
  const upstream = await fetch(COMPLETIONS_URL, {
    method: 'POST',
    redirect: 'error',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })

  if (upstream.status === 401 && mayRetry) {
    tokenCache = null
    return requestCompletion(body, false)
  }
  return upstream
}

function safeErrorCode(error) {
  if (error instanceof Error && /^(oauth_\d+|oauth_invalid_response)$/.test(error.message)) {
    return error.message
  }
  return 'upstream_connection_failed'
}

async function complete(request, response) {
  if (!authorized(request)) {
    json(response, 401, { error: 'unauthorized' })
    return
  }

  if (!request.headers['content-type']?.toLowerCase().startsWith('application/json')) {
    json(response, 415, { error: 'content_type_must_be_json' })
    return
  }

  let body
  try {
    body = await readJson(request)
  } catch (error) {
    json(response, error?.message === 'body_too_large' ? 413 : 400, { error: 'invalid_request' })
    return
  }

  if (!validCompletion(body)) {
    json(response, 400, { error: 'invalid_completion' })
    return
  }

  try {
    const upstream = await requestCompletion(body)

    if (upstream.status === 401) tokenCache = null
    if (!upstream.ok) {
      console.error(`[relay] completion_${upstream.status}`)
      json(response, 502, { error: 'gigachat_unavailable' })
      return
    }
    const result = await upstream.json()
    json(response, 200, result)
  } catch (error) {
    console.error(`[relay] ${safeErrorCode(error)}`)
    json(response, 502, { error: 'gigachat_connection_failed' })
  }
}

createServer(async (request, response) => {
  if (request.method === 'GET' && request.url === '/health') {
    json(response, 200, { ok: true })
    return
  }
  if (request.method === 'POST' && request.url === '/v1/chat/completions') {
    await complete(request, response)
    return
  }
  json(response, 404, { error: 'not_found' })
}).listen(PORT, '0.0.0.0', () => {
  console.log(`GigaChat relay is listening on port ${PORT}`)
})
