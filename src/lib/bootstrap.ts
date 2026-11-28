/**
 * First-run bootstrap: provisions the operator tenant, default focus profiles,
 * preferences, the G2 device entry, consent records and the simulator integration.
 * Idempotent — safe to call on every cold start. Server-only.
 */
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'
import { ensureSimulatorIntegration } from '@/packages/telegram-adapter/simulator'

const log = logger('bootstrap')

const PROFILE_DEFAULTS: Array<{
  key: string; name: string; priorityThreshold: number; allowedSources: string[]
  importantContacts: string[]; digestFrequency: string; verbosity: string
  voiceEnabled: boolean; actionPermissions: string[]; quiet?: [string, string]
}> = [
  {
    key: 'DEEP_WORK', name: 'Deep Work', priorityThreshold: 70,
    allowedSources: ['TELEGRAM', 'SIMULATOR'], importantContacts: [],
    digestFrequency: 'TWICE_DAILY', verbosity: 'MINIMAL', voiceEnabled: true,
    actionPermissions: ['telegram:send_messages'], quiet: null as never,
  },
  {
    key: 'MEETING', name: 'Meeting', priorityThreshold: 80,
    allowedSources: ['TELEGRAM'], importantContacts: [],
    digestFrequency: 'OFF', verbosity: 'MINIMAL', voiceEnabled: false,
    actionPermissions: [],
  },
  {
    key: 'WALKING', name: 'Walking', priorityThreshold: 45,
    allowedSources: ['TELEGRAM', 'SIMULATOR'], importantContacts: [],
    digestFrequency: 'HOURLY', verbosity: 'COMPACT', voiceEnabled: true,
    actionPermissions: ['telegram:send_messages'],
  },
  {
    key: 'PERSONAL', name: 'Personal', priorityThreshold: 40,
    allowedSources: ['TELEGRAM'], importantContacts: ['Family', 'Alice'],
    digestFrequency: 'DAILY', verbosity: 'COMPACT', voiceEnabled: true,
    actionPermissions: ['telegram:send_messages'],
    quiet: ['22:00', '07:30'],
  },
  {
    key: 'COMMUNITY_MANAGER', name: 'Community Manager', priorityThreshold: 30,
    allowedSources: ['TELEGRAM', 'SIMULATOR'], importantContacts: ['@maya_builds', '@alice_ops', 'moderator'],
    digestFrequency: 'HOURLY', verbosity: 'DETAILED', voiceEnabled: true,
    actionPermissions: ['telegram:send_messages'],
  },
  {
    key: 'CUSTOM', name: 'Custom', priorityThreshold: 50,
    allowedSources: ['TELEGRAM', 'SIMULATOR'], importantContacts: [],
    digestFrequency: 'DAILY', verbosity: 'COMPACT', voiceEnabled: true,
    actionPermissions: ['telegram:send_messages'],
  },
]

export const bootstrap = async (): Promise<{ tenantId: string; userId: string }> => {
  // Tenant + operator (idempotent by slug/email).
  let tenant = await db.tenant.findUnique({ where: { slug: 'azimara-ops' } })
  if (!tenant) {
    tenant = await db.tenant.create({ data: { name: 'AI Azimara Operations', slug: 'azimara-ops' } })
    log.info('tenant created', { tenantId: tenant.id })
  }
  let user = await db.user.findFirst({ where: { tenantId: tenant.id, email: 'operator@azimara.dev' } })
  if (!user) {
    user = await db.user.create({
      data: { tenantId: tenant.id, email: 'operator@azimara.dev', displayName: 'Operator', role: 'admin', timezone: 'Africa/Nairobi' },
    })
    log.info('operator created', { userId: user.id })
  }
  await db.userPreferences.upsert({
    where: { userId: user.id },
    create: { userId: user.id, retentionDays: 30, storeRawAudio: false, redactLogs: true, aiBudgetPerDay: 400, digestHourUtc: 7 },
    update: {},
  })

  // Focus profiles (idempotent per user+key).
  const existingProfiles = await db.focusProfile.findMany({ where: { userId: user.id } })
  if (existingProfiles.length === 0) {
    for (const p of PROFILE_DEFAULTS) {
      await db.focusProfile.create({
        data: {
          tenantId: tenant.id, userId: user.id, key: p.key, name: p.name,
          active: p.key === 'COMMUNITY_MANAGER', // a profile that shows the product working
          allowedSourcesJson: JSON.stringify(p.allowedSources),
          priorityThreshold: p.priorityThreshold,
          quietStart: p.quiet?.[0] ?? null, quietEnd: p.quiet?.[1] ?? null,
          importantContactsJson: JSON.stringify(p.importantContacts),
          digestFrequency: p.digestFrequency, verbosity: p.verbosity,
          voiceEnabled: p.voiceEnabled, actionPermissionsJson: JSON.stringify(p.actionPermissions),
          isDefault: p.key === 'PERSONAL',
        },
      })
    }
    log.info('focus profiles provisioned')
  } else if (!existingProfiles.some((p) => p.active)) {
    const fallback = existingProfiles.find((p) => p.isDefault) ?? existingProfiles[0]
    await db.focusProfile.update({ where: { id: fallback.id }, data: { active: true } })
  }

  // G2 device entry (pairing target).
  const device = await db.device.findFirst({ where: { tenantId: tenant.id, userId: user.id, kind: 'G2' } })
  let deviceId = device?.id
  if (!deviceId) {
    const created = await db.device.create({
      data: { tenantId: tenant.id, userId: user.id, kind: 'G2', name: 'Even Realities G2', status: 'OFFLINE' },
    })
    deviceId = created.id
  }

  // Consent baseline is seeded once. A revoked subject must stay revoked when the
  // demo session endpoint re-bootstraps on the next page load.
  const consents = await db.consentRecord.findMany({ where: { userId: user.id } })
  const have = new Set(consents.map((c) => c.subject))
  for (const subject of ['ai_processing', 'voice_processing', 'outbound_messaging']) {
    if (!have.has(subject)) {
      await db.consentRecord.create({
        data: {
          tenantId: tenant.id, userId: user.id, subject,
          scope: subject === 'ai_processing' ? 'LLM summarization, drafting and extraction on ingested text'
            : subject === 'voice_processing' ? 'Speech-to-text for voice commands; audio is never stored'
            : 'Sending approved replies to selected chats',
          granted: true,
        },
      })
    }
  }

  // Simulator integration (bootstrap only enables it when the env allows).
  if (process.env.GLANCEWIRE_SIMULATOR_ENABLED !== 'false') {
    await ensureSimulatorIntegration(tenant.id, user.id)
  }

  return { tenantId: tenant.id, userId: user.id }
}
