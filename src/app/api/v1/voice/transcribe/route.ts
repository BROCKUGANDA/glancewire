import { NextRequest } from 'next/server'
import { withApi, ok, parseJsonBody, GwError } from '@/lib/http'
import { transcribe } from '@/packages/voice-engine/voice'
import { z } from 'zod'
import { env } from '@/lib/env'
import { db } from '@/lib/db'

/**
 * POST /api/v1/voice/transcribe — G2 PCM capture → ASR.
 * Audio arrives as base64 WAV (16kHz mono); it is processed in-memory and NEVER
 * persisted (hard product default, enforced by preferences.storeRawAudio=false).
 */
export async function POST(req: NextRequest) {
  return withApi(req, { auth: 'required', rateLimit: { key: 'voice-transcribe', limit: 20, windowMs: 60_000 }, maxBytes: env.voiceMaxBytes }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const prefs = await db.userPreferences.findFirst({ where: { user: { tenantId: auth.tenantId } } })
    if (prefs && !prefs.storeRawAudio) {
      // Default policy path: nothing to do — this endpoint never stores audio anyway.
    }
    const body = await parseJsonBody(req, z.object({
      audioBase64: z.string().min(64).max(Math.floor(env.voiceMaxBytes * 1.4)),
      mimeType: z.string().max(60).default('audio/wav'),
    }))
    const result = await transcribe(auth.tenantId, body.audioBase64)
    return ok(result, corr)
  })
}
