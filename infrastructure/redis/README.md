# Redis in GLANCEWIRE (scale-out target — not implemented)

The sandbox runtime uses in-process implementations with production-compatible interfaces:

| Sandbox (current) | Redis adapter (target) | Interface |
| --- | --- | --- |
| `src/lib/bus.ts` (EventEmitter map) | Redis pub/sub (`signal.created`, `action.executed`, …) | `bus.on(event, handler)`, `bus.emit(event, payload)` |
| `src/lib/rate-limit.ts` (token bucket map) | `INCR`+`PEXPIRE` per key window | `rateLimiter.check(key, limit, windowMs)` |
| Long-poll registry (per-process) | Distributed claim via `SET NX` + heartbeat | `startLongPoll(connectionId)` stays identical |
| AI budget counter | Persisted audit count already survives restarts; Redis cache optional | `assertAiBudget(tenantId)` unchanged |

Swap points are isolated in the two lib files — no call-site changes are required. Wire adapters by
reading `REDIS_URL` in `src/lib/env.ts` and replacing the implementations. The shipped compose
file intentionally does **not** include Redis because nothing consumes it yet.

## Local redis

```bash
redis-server --appendonly yes        # or: docker compose up redis
```
