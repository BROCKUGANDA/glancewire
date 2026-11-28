/**
 * HTTP plumbing: correlation IDs, response envelope, auth guard, rate limiting,
 * payload caps. Every /api/v1 handler routes through these helpers so error
 * contracts stay identical across the API surface. Server-only.
 */
import { NextRequest, NextResponse } from 'next/server'
import type { ZodType } from 'zod'
import { randomToken } from '@/lib/crypto'
import { resolveAuth, type AuthContext } from '@/lib/auth'
import { logger } from '@/lib/logger'
import { HTTP_STATUS_BY_CODE, type ErrorCode } from '@/packages/contracts'
import { rateLimiter } from '@/lib/rate-limit'

const log = logger('http')

/** The body limit declared by withApi for the current request, enforced when parsed. */
const bodyLimits = new WeakMap<NextRequest, number>()

export class GwError extends Error {
  readonly code: ErrorCode
  readonly details?: Record<string, unknown>
  constructor(code: ErrorCode, message: string, details?: Record<string, unknown>) {
    super(message)
    this.code = code
    this.details = details
  }
}

export const correlationId = (req: NextRequest): string =>
  req.headers.get('x-correlation-id') ?? randomToken(9)

export const ok = <T>(data: T, correlationIdValue: string, init?: ResponseInit): NextResponse =>
  NextResponse.json({ ok: true, data, correlationId: correlationIdValue }, { status: 200, ...init })

export const fail = (code: ErrorCode, message: string, correlationIdValue: string, details?: Record<string, unknown>, retryAfterSeconds?: number): NextResponse => {
  const retryable = ['RATE_LIMITED', 'UPSTREAM_TIMEOUT', 'TELEGRAM_UNREACHABLE', 'AI_TIMEOUT', 'AI_UNAVAILABLE', 'INTERNAL'].includes(code)
  const headers: Record<string, string> = retryable ? { 'Retry-After': String(retryAfterSeconds ?? 5) } : {}
  return NextResponse.json(
    { ok: false, error: { code, message, retryable, ...(details ? { details } : {}), correlationId: correlationIdValue }, correlationId: correlationIdValue },
    { status: HTTP_STATUS_BY_CODE[code], headers },
  )
}

/** Handler wrapper: correlation ID, auth, payload cap, rate limit, uniform errors. */
export const withApi = (
  req: NextRequest,
  opts: {
    auth?: 'required' | 'none'
    /** Session kinds allowed to call this route. Operator-only by default. */
    allow?: Array<AuthContext['kind']>
    rateLimit?: { key: string; limit: number; windowMs: number }
    maxBytes?: number
  },
  fn: (ctx: { auth: AuthContext | null; corr: string }) => Promise<NextResponse>,
): Promise<NextResponse> => (async () => {
  const corr = correlationId(req)
  try {
    if (opts.maxBytes) bodyLimits.set(req, opts.maxBytes)
    const contentLength = Number(req.headers.get('content-length') ?? '0')
    if (opts.maxBytes && contentLength > opts.maxBytes) {
      return fail('PAYLOAD_TOO_LARGE', `Body exceeds ${opts.maxBytes} bytes`, corr)
    }
    let auth: AuthContext | null = null
    if (opts.auth !== 'none') {
      auth = await resolveAuth(req.headers.get('authorization'))
      if (!auth) return fail('UNAUTHORIZED', 'Valid bearer token required', corr)
      const allowed = opts.allow ?? ['OPERATOR']
      if (!allowed.includes(auth.kind)) {
        return fail('FORBIDDEN', `This endpoint requires ${allowed.join(' or ')} access`, corr)
      }
    }
    if (opts.rateLimit) {
      const forwarded = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
      const identity = auth?.sessionId ?? forwarded ?? req.headers.get('x-real-ip') ?? 'anonymous'
      const verdict = rateLimiter.check(`${opts.rateLimit.key}:${identity}`, opts.rateLimit.limit, opts.rateLimit.windowMs)
      if (!verdict.allowed) {
        return fail('RATE_LIMITED', 'Too many requests — slow down', corr, { retryAfterMs: verdict.retryAfterMs }, Math.ceil(verdict.retryAfterMs / 1000))
      }
    }
    return await fn({ auth, corr })
  } catch (err) {
    if (err instanceof GwError) {
      log.warn('handled api error', { code: err.code, msg: err.message })
      return fail(err.code, err.message, corr, err.details)
    }
    const typedCode = err && typeof err === 'object' && 'code' in err && typeof err.code === 'string' ? err.code : null
    if (typedCode && typedCode in HTTP_STATUS_BY_CODE) {
      const code = typedCode as ErrorCode
      const message = err instanceof Error ? err.message : code
      const details = err && typeof err === 'object' && 'details' in err && typeof err.details === 'object' && err.details !== null
        ? err.details as Record<string, unknown>
        : undefined
      log.warn('typed api error', { code, msg: message })
      return fail(code, message, corr, details)
    }
    log.error('unhandled api error', { path: new URL(req.url).pathname, err: String(err) })
    return fail('INTERNAL', 'Internal error — see correlation ID in server logs', corr)
  }
})()

export const parseJsonBody = async <T>(req: NextRequest, schema: ZodType<T>): Promise<T> => {
  let raw: unknown
  try {
    const text = await req.text()
    const limit = bodyLimits.get(req)
    if (limit != null && Buffer.byteLength(text, 'utf8') > limit) {
      throw new GwError('PAYLOAD_TOO_LARGE', `Body exceeds ${limit} bytes`)
    }
    raw = text.length === 0 ? {} : JSON.parse(text)
  } catch (err) {
    if (err instanceof GwError) throw err
    throw new GwError('VALIDATION_ERROR', 'Body must be JSON')
  }
  const parsed = schema.safeParse(raw)
  if (!parsed.success) {
    const first = parsed.error?.issues?.[0]
    throw new GwError('VALIDATION_ERROR', first ? `${String(first.path.join('.'))}: ${first.message}` : 'Invalid request body', {
      issues: parsed.error?.issues?.map((i) => ({ path: i.path.map(String).join('.'), message: i.message })),
    })
  }
  return parsed.data
}
