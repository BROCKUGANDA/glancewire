/**
 * In-process pub/sub event bus — the seam between the ingestion pipeline, the
 * G2 delivery path and the companion UI's polling layer.
 * Production note: swap the emitter for Redis pub/sub (infrastructure/redis) — the
 * interface is intentionally identical.
 */

export interface BusEvents {
  'signal.created': { tenantId: string; signalId: string; priority: number }
  'telegram.message_received': { tenantId: string; conversationId: string; messageId: string }
  'telegram.message_sent': { tenantId: string; conversationId: string; externalRef: string | null; simulated: boolean }
  'action.executed': { tenantId: string; actionId: string; ok: boolean }
  'commitment.detected': { tenantId: string; commitmentId: string }
  'device.delivered': { tenantId: string; signalId: string; deviceId: string | null; status: string }
}

type Handler<K extends keyof BusEvents> = (payload: BusEvents[K]) => void | Promise<void>

const globalForBus = globalThis as unknown as {
  __gwBusHandlers: Map<keyof BusEvents, Set<Handler<never>>> | undefined
}

const handlers = (): Map<keyof BusEvents, Set<Handler<never>>> => {
  if (!globalForBus.__gwBusHandlers) globalForBus.__gwBusHandlers = new Map()
  return globalForBus.__gwBusHandlers
}

export const bus = {
  on<K extends keyof BusEvents>(event: K, handler: Handler<K>): () => void {
    const map = handlers()
    if (!map.has(event)) map.set(event, new Set())
    const set = map.get(event)!
    set.add(handler as Handler<never>)
    return () => set.delete(handler as Handler<never>)
  },
  async emit<K extends keyof BusEvents>(event: K, payload: BusEvents[K]): Promise<void> {
    const set = handlers().get(event)
    if (!set) return
    await Promise.allSettled([...set].map((h) => (h as Handler<K>)(payload)))
  },
}
