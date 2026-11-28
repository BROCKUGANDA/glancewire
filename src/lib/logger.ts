/**
 * Structured logger with mandatory redaction.
 * Message bodies, tokens and audio never appear in logs — only shapes and lengths.
 * Server-only.
 */
import { env } from './env'

type Level = 'debug' | 'info' | 'warn' | 'error'

const LEVELS: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 }

/** Patterns whose values must never be logged. */
const REDACT_PATTERNS: Array<[RegExp, string]> = [
  [/\d{6,}:[A-Za-z0-9_-]{30,}/g, '<bot-token>'],
  [/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer <token>'],
  [/sk-[A-Za-z0-9]{16,}/g, '<api-key>'],
  [/ghp_[A-Za-z0-9]{20,}/g, '<github-token>'],
  [/"(?:bot_token|token|secret|password|webhookSecret)"\s*:\s*"[^"]*"/gi, '"$1":"<redacted>"'],
]

export const redact = (text: string): string => {
  let out = text
  for (const [pattern, replacement] of REDACT_PATTERNS) out = out.replace(pattern, replacement)
  return out
}

/** Summarize arbitrary values safely: content shape only, never content. */
const shapeOf = (value: unknown, depth = 0): unknown => {
  if (value == null) return value
  if (depth >= 3) return '…'
  if (typeof value === 'string') return value.length > 24 ? `<str len=${value.length}>` : redact(value)
  if (typeof value === 'number' || typeof value === 'boolean') return value
  if (Array.isArray(value)) return { arr: value.length }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>
    const keys = Object.keys(obj).slice(0, 8)
    const out: Record<string, unknown> = {}
    for (const k of keys) out[k] = shapeOf(obj[k], depth + 1)
    return out
  }
  return typeof value
}

const write = (level: Level, scope: string, message: string, meta?: Record<string, unknown>): void => {
  const threshold = env.nodeEnv === 'production' ? LEVELS.info : LEVELS.debug
  if (LEVELS[level] < threshold) return
  const line = {
    t: new Date().toISOString(),
    level,
    scope,
    msg: redact(message),
    ...(meta ? { meta: shapeOf(meta) } : {}),
  }
  const serialized = JSON.stringify(line)
  if (level === 'error') console.error(serialized)
  else if (level === 'warn') console.warn(serialized)
  else console.log(serialized)
}

export interface Logger {
  debug(message: string, meta?: Record<string, unknown>): void
  info(message: string, meta?: Record<string, unknown>): void
  warn(message: string, meta?: Record<string, unknown>): void
  error(message: string, meta?: Record<string, unknown>): void
  child(scope: string): Logger
}

export const logger = (scope: string): Logger => ({
  debug: (m, meta) => write('debug', scope, m, meta),
  info: (m, meta) => write('info', scope, m, meta),
  warn: (m, meta) => write('warn', scope, m, meta),
  error: (m, meta) => write('error', scope, m, meta),
  child: (sub) => logger(`${scope}:${sub}`),
})
