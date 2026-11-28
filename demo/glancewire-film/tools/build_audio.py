"""Generate edge-TTS narration, exact beat timings, voiceover stem and ambient score."""
from __future__ import annotations

import json
import math
import subprocess
import wave
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from scipy.signal import butter, sosfilt

ROOT = Path(__file__).resolve().parents[1]
AUDIO = ROOT / "assets" / "audio"
VO_DIR = AUDIO / "beats"
AUDIO.mkdir(parents=True, exist_ok=True)
VO_DIR.mkdir(parents=True, exist_ok=True)

CONFIG = json.loads((ROOT / "narration.json").read_text(encoding="utf-8"))
VOICE = CONFIG["voice"]
RATE = CONFIG["rate"]
PITCH = CONFIG["pitch"]
SR = 48_000

LEAD_IN = 0.7
SCENE_PRE_ROLL = 0.45
SCENE_GAP = 0.55
BEAT_GAP = 0.26


def synth(beat: dict) -> tuple[str, Path]:
    out = VO_DIR / f"{beat['id']}.mp3"
    if not out.exists() or out.stat().st_size == 0:
        subprocess.run(
            [
                "edge-tts",
                "--voice", VOICE,
                f"--rate={RATE}",
                f"--pitch={PITCH}",
                "--text", beat["text"],
                "--write-media", str(out),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )
    return beat["id"], out


def duration(path: Path) -> float:
    raw = subprocess.check_output(
        [
            "ffprobe", "-v", "error",
            "-show_entries", "format=duration",
            "-of", "default=nw=1:nk=1",
            str(path),
        ],
        text=True,
    )
    return float(raw.strip())


beats = [beat for scene in CONFIG["scenes"] for beat in scene["beats"]]
with ThreadPoolExecutor(max_workers=4) as pool:
    paths = dict(pool.map(synth, beats))

weights = {"w": 0.75, "x": 0.23}
timeline_scenes: list[dict] = []
cursor = LEAD_IN
vo = None
total_samples = 0

# First pass: time every scene and beat.
for index, scene in enumerate(CONFIG["scenes"]):
    scene_start = cursor
    beat_cursor = scene_start + SCENE_PRE_ROLL
    out_beats = []
    for beat in scene["beats"]:
        path = paths[beat["id"]]
        seconds = duration(path)
        out_beats.append(
            {
                "id": beat["id"],
                "caption": beat["caption"],
                "text": beat["text"],
                "start": round(beat_cursor, 3),
                "duration": round(seconds, 3),
                "file": f"assets/audio/beats/{beat['id']}.mp3",
            }
        )
        beat_cursor += seconds + BEAT_GAP
    scene_end = beat_cursor - BEAT_GAP + scene["tail"]
    timeline_scenes.append(
        {
            "id": scene["id"],
            "title": scene["title"],
            "start": round(scene_start, 3),
            "duration": round(scene_end - scene_start, 3),
            "beats": out_beats,
        }
    )
    cursor = scene_end + (SCENE_GAP if index < len(CONFIG["scenes"]) - 1 else 0)

duration_total = cursor + 1.2
total_samples = int(math.ceil(duration_total * SR))
vo = np.zeros(total_samples, dtype=np.float32)

for scene in timeline_scenes:
    for beat in scene["beats"]:
        raw = subprocess.check_output(
            ["ffmpeg", "-v", "error", "-i", str(paths[beat["id"]]), "-ar", str(SR), "-ac", "1", "-f", "s16le", "-"],
        )
        samples = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
        offset = int(round(beat["start"] * SR))
        end = min(total_samples, offset + samples.size)
        vo[offset:end] += samples[: end - offset]

# Light voice polish: high-pass rumble, gentle compression, peak normalize.
sos = butter(2, 90, btype="highpass", fs=SR, output="sos")
vo = sosfilt(sos, vo).astype(np.float32)
peak = float(np.max(np.abs(vo))) or 1.0
vo = np.tanh((vo / peak) * 1.15) * 0.89
vo *= 0.89 / (float(np.max(np.abs(vo))) or 1.0)

with wave.open(str(AUDIO / "vo.wav"), "wb") as fh:
    fh.setnchannels(1)
    fh.setsampwidth(2)
    fh.setframerate(SR)
    fh.writeframes((np.clip(vo, -1, 1) * 32767).astype("<i2").tobytes())

# Ambient score: slow minor progression, soft pulse, airy top line.
seconds = total_samples / SR
t = np.arange(total_samples, dtype=np.float64) / SR
music = np.zeros(total_samples, dtype=np.float64)

progression = [
    [110.00, 164.81, 261.63, 329.63],  # Am add9
    [87.31, 130.81, 220.00, 329.63],   # Fmaj7
    [98.00, 146.83, 246.94, 293.66],   # G
    [130.81, 196.00, 261.63, 392.00],  # C
]
bar = 7.5
for bar_index in range(int(math.ceil(seconds / bar))):
    start = bar_index * bar
    end = min(seconds, start + bar + 1.2)
    idx = slice(int(start * SR), int(end * SR))
    local = t[idx] - start
    chord = progression[bar_index % len(progression)]
    env = np.minimum(1.0, local / 1.6) * np.minimum(1.0, np.maximum(0.0, (end - start - local) / 1.4))
    for voice_index, freq in enumerate(chord):
        detune = 1 + (voice_index - 1.5) * 0.0017
        amp = 0.09 if voice_index < 2 else 0.045
        music[idx] += amp * env * np.sin(2 * np.pi * freq * detune * local + voice_index * 0.8)
        music[idx] += amp * 0.24 * env * np.sin(2 * np.pi * freq * 2 * detune * local + 1.7)

# Air line enters at 18s and drifts between two notes.
air_env = np.clip((t - 18) / 5, 0, 1) * np.clip((seconds - t) / 4, 0, 1)
music += 0.018 * air_env * np.sin(2 * np.pi * (523.25 + 3 * np.sin(t / 9)) * t)
music += 0.012 * air_env * np.sin(2 * np.pi * (659.25 + 2 * np.sin(t / 11 + 1)) * t)

# Soft pulse every 2 seconds, felt more than heard.
for pulse in np.arange(2.0, seconds - 2, 2.0):
    start = int(pulse * SR)
    length = int(0.55 * SR)
    local = np.arange(length) / SR
    env = np.exp(-local * 8.5)
    music[start:start + length] += 0.035 * env * np.sin(2 * np.pi * 82.41 * local)

sos_low = butter(2, 1800, btype="lowpass", fs=SR, output="sos")
music = sosfilt(sos_low, music)
music = np.tanh(music * 1.4)
music *= 0.72 / (float(np.max(np.abs(music))) or 1.0)
fade = np.ones(total_samples)
fade_in = int(2.0 * SR)
fade_out = int(4.0 * SR)
fade[:fade_in] = np.linspace(0, 1, fade_in)
fade[-fade_out:] = np.linspace(1, 0, fade_out)
music *= fade

# Subtle stereo width; keep mono-compatible.
delay = int(0.011 * SR)
left = music
right = np.concatenate([np.zeros(delay), music[:-delay]]) * 0.94 + music * 0.06
stereo = np.stack([left, right], axis=1)
stereo *= 0.72 / (float(np.max(np.abs(stereo))) or 1.0)
with wave.open(str(AUDIO / "bgm.wav"), "wb") as fh:
    fh.setnchannels(2)
    fh.setsampwidth(2)
    fh.setframerate(SR)
    fh.writeframes((np.clip(stereo, -1, 1) * 32767).astype("<i2").tobytes())

timing = {
    "voice": VOICE,
    "duration": round(duration_total, 3),
    "scenes": timeline_scenes,
}
(ROOT / "audio_timing.json").write_text(json.dumps(timing, indent=2), encoding="utf-8")
print(json.dumps({"duration": round(duration_total, 2), "scenes": [
    {"id": s["id"], "start": s["start"], "duration": s["duration"]} for s in timeline_scenes
]}))
