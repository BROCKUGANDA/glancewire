/**
 * In-memory token bucket rate limiter.
 * Production: same interface, backed by Redis (infrastructure/redis) for multi-instance
 * deployments. Server-only.
 */

interface Bucket {
  tokens: number
  lastRefill: number
}

const globalForRL = globalThis as unknown as { __gwRateBuckets: Map<string, Bucket> | undefined }

const buckets = (): Map<string, Bucket> => {
  if (!globalForRL.__gwRateBuckets) globalForRL.__gwRateBuckets = new Map()
  return globalForRL.__gwRateBuckets
}

export const rateLimiter = {
  check(key: string, limit: number, windowMs: number): { allowed: boolean; retryAfterMs: number } {
    const map = buckets()
    const now = Date.now()
    // opportunistic GC so the map cannot grow unbounded
    if (map.size > 5000) {
      for (const [k, b] of map) if (now - b.lastRefill > 10 * windowMs) map.delete(k)
    }
    const bucket = map.get(key) ?? { tokens: limit, lastRefill: now }
    const refill = ((now - bucket.lastRefill) / windowMs) * limit
    bucket.tokens = Math.min(limit, bucket.tokens + refill)
    bucket.lastRefill = now
    if (bucket.tokens < 1) {
      map.set(key, bucket)
      return { allowed: false, retryAfterMs: Math.ceil(((1 - bucket.tokens) / limit) * windowMs) }
    }
    bucket.tokens -= 1
    map.set(key, bucket)
    return { allowed: true, retryAfterMs: 0 }
  },
  reset(key?: string): void {
    const map = buckets()
    if (key) map.delete(key)
    else map.clear()
  },
}
