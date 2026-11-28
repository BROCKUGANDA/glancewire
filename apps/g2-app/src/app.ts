/**
 * GLANCEWIRE G2 — app entry point.
 * The Even Hub MVP host instantiates the bridge with the paired session token and
 * API base. Pairing: the wearer enters the 6-digit code shown in the companion
 * (Device Management) on the phone-side setup, which calls POST /api/v1/auth/pair
 * and hands the device token to Even Hub for this app.
 */
import { EvenHubBridge, type BridgeHost } from './bridge/g2-bridge'

declare global {
  interface Window {
    GLANCEWIRE_HOST?: BridgeHost
    glancewire?: EvenHubBridge
  }
}

const log = (msg: string, meta?: Record<string, unknown>): void =>
  console.log(JSON.stringify({ t: new Date().toISOString(), app: 'glancewire-g2', msg, ...(meta ?? {}) }))

export const boot = async (): Promise<EvenHubBridge | null> => {
  const host = typeof window !== 'undefined' ? window.GLANCEWIRE_HOST : undefined
  if (!host || !host.token) {
    log('missing GLANCEWIRE_HOST config (apiBase/token from pairing) — staying on startup screen')
    return null
  }
  const bridge = new EvenHubBridge(host, log)
  await bridge.init()
  if (typeof window !== 'undefined') window.glancewire = bridge
  return bridge
}

void boot()
