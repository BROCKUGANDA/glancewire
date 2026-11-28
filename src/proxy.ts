import { NextRequest, NextResponse } from 'next/server'

/**
 * The Even Hub G2 app runs in a WebView with a different origin, so every API
 * call is cross-origin. This proxy answers preflights and emits the CORS headers
 * on actual responses. Authentication remains bearer-token based; CORS is not
 * treated as authorization.
 */
const ALLOW_HEADERS = [
  'authorization',
  'content-type',
  'x-correlation-id',
  'x-gw-voice-context',
  'x-telegram-bot-api-secret-token',
].join(', ')

const corsHeaders = (origin: string | null): Record<string, string> => {
  const configured = (process.env.GLANCEWIRE_ALLOWED_ORIGINS ?? '*')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
  const wildcard = configured.includes('*')
  const allowed = wildcard ? '*' : origin && configured.includes(origin) ? origin : null
  if (!allowed) return {}
  return {
    'access-control-allow-origin': allowed,
    'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'access-control-allow-headers': ALLOW_HEADERS,
    'access-control-expose-headers': 'x-correlation-id',
    'access-control-max-age': '86400',
    vary: 'Origin',
  }
}

export function proxy(req: NextRequest): NextResponse {
  const origin = req.headers.get('origin')
  const headers = corsHeaders(origin)

  // A browser preflight from a non-allowlisted origin must fail before routing.
  if (req.method === 'OPTIONS') {
    if (origin && Object.keys(headers).length === 0) {
      return new NextResponse(null, { status: 403 })
    }
    return new NextResponse(null, { status: 204, headers })
  }

  const response = NextResponse.next()
  for (const [key, value] of Object.entries(headers)) response.headers.set(key, value)
  return response
}

export const config = {
  matcher: '/api/:path*',
}
