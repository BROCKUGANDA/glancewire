# Prioritized Even Realities API Feature Requests

1. **Server-push to the wearable (G2 → app message channel).** Today the G2 app must poll the
   phone/network bridge for the signal feed. A server-initiated push (even a lightweight
   "signals changed" tick) would cut display latency for CRITICAL signals from seconds to
   milliseconds and let us drop polling entirely — better battery, instant arrival pulses.

2. **Persistent background execution / scheduling for Even Hub apps.** Commitment follow-ups, daily
   briefs and quiet-hour re-evaluation need timed execution independent of the app being on screen.
   A documented alarm/job API (even one-shot) would let us implement reminders natively on the
   device instead of relying on the companion being open.

3. **Microphone streaming API with backpressure.** The current capture pattern is fixed-window PCM
   chunks. A streaming interface with VAD (voice-activity detection) support would enable
   interruptible voice sessions ("support interruption, cancellation, timeout" is already in our
   state machine) and shorter perceived latency — start processing while the wearer is still speaking.

4. **Documented gesture timing + firmware-level gesture event stream.** We implemented the documented
   touch mapping (single/double press, swipe, long-press with release semantics) behind an isolated
   bridge, but exact hold thresholds and event ordering differ across firmware revisions. A
   published timing contract (and an event log API for diagnostics) would make device verification
   deterministic.

5. **Richer monochrome primitives (progress arc, marquee, safe-area metadata).** Confirmation
   countdowns and listening waveforms are currently drawn as text/shapes. First-class primitives —
   an arc/progress element, a marquee for over-length lines, and queryable safe-area insets — would
   improve legibility without touching the 576×288 grid.
