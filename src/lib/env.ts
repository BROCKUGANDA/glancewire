/**
 * Environment configuration. Explicit, validated, and honest about what is missing.
 * Secrets never reach the client bundle: only server modules may import this file.
 */

const bool = (v: string | undefined, dflt: boolean): boolean =>
  v == null || v === '' ? dflt : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase())

const int = (v: string | undefined, dflt: number): number => {
  const n = v == null || v === '' ? NaN : Number.parseInt(v, 10)
  return Number.isFinite(n) ? n : dflt
}

export const env = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  databaseUrl: process.env.DATABASE_URL ?? 'file:./db/custom.db',
  /** 32+ byte secret for session token signing and credential encryption. */
  appSecret: process.env.GLANCEWIRE_APP_SECRET ?? '',
  /** Long-poll mode: outbound Telegram Bot API base (SSRF-guarded). */
  telegramApiBase: process.env.TELEGRAM_API_BASE ?? 'https://api.telegram.org',
  /** Allow the deterministic simulator feed (clearly labeled, never mixed with real data). */
  simulatorEnabled: bool(process.env.GLANCEWIRE_SIMULATOR_ENABLED, true),
  /** AI call budget guard (also enforced per-user in DB preferences). */
  aiTimeoutMs: int(process.env.GLANCEWIRE_AI_TIMEOUT_MS, 25_000),
  asrTimeoutMs: int(process.env.GLANCEWIRE_ASR_TIMEOUT_MS, 30_000),
  /** Max webhook body bytes (defense against oversized deliveries). */
  webhookMaxBytes: int(process.env.GLANCEWIRE_WEBHOOK_MAX_BYTES, 256 * 1024),
  /** Max audio body bytes (~30s of 16kHz mono 16-bit WAV ≈ 1 MB). */
  voiceMaxBytes: int(process.env.GLANCEWIRE_VOICE_MAX_BYTES, 5 * 1024 * 1024),
  actionConfirmTtlMs: int(process.env.GLANCEWIRE_ACTION_CONFIRM_TTL_MS, 15_000),
} as const

/** The app must boot even without a configured secret in sandbox demo mode, but it warns. */
export const secretReady = (): boolean => env.appSecret.length >= 32

export const requireSecret = (): Uint8Array | string => {
  if (env.appSecret.length >= 32) return env.appSecret
  // Deterministic sandbox fallback so the demo is stable across dev-server reloads.
  // In production this path refuses to boot (see bootstrap check in auth.ts).
  return 'glancewire-sandbox-development-secret-do-not-use-in-production'
}
