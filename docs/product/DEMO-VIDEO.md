# GlanceWire — Demo Video

**Runtime:** 2:40 · **Format:** 1920×1080, 30 fps, H.264 + AAC · **Narration:** edge-TTS `en-US-AndrewNeural`, −5% pace
**Source:** `demo/glancewire-film` (HyperFrames) · **Audio:** `assets/audio/vo.wav` + ducked `bgm.wav`
**Download:** https://github.com/BROCKUGANDA/glancewire/releases/download/v1.1.0/glancewire-demo-v1.0.0.mp4
**Poster:** https://github.com/BROCKUGANDA/glancewire/releases/download/v1.1.0/glancewire-demo-poster.jpg

## Chapter map

| Time | Chapter | What is on screen |
| --- | --- | --- |
| 0:00 | Hook | Six messages → four alarms → one decision; real G2 frame |
| 0:09 | The feed problem | Interruption/noise typography; Glance → Think → Act |
| 0:23 | Glance | Real overview, explainable P83 signal, weighted reasons, profile gate, G2 count |
| 0:53 | Think | Real thread summary, open questions, commitment radar, inferred date |
| 1:15 | Act | Reply Studio, 15-second confirmation, G2 detail → summary → confirm → sent |
| 1:44 | Trust | Live consent states, data rights, redacted audit trail |
| 2:03 | Built | Real Telegram connections, deterministic pipeline, official Even Hub app, 89 tests |
| 2:29 | Close | Wordmark, repository QR, track and credit |

## Reproduction

```bash
cd demo/glancewire-film
python tools/build_audio.py          # edge-TTS + exact beat timings + score
npx hyperframes check                # render contract
npx hyperframes render --quality looks --output glancewire-demo-master.mp4
bash tools/mix.sh <master.mp4> glancewire-demo.mp4
```

Every product frame comes from the running companion at `localhost:3100`; G2 frames come from the
companion simulator running the shared reducer. The simulator is labelled on screen. The live
Telegram bot path is described as implemented and pending a real token; no fake live-bot receipt is
shown. Hardware timing remains pending a physical G2.
