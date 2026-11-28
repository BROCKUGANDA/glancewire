#!/usr/bin/env bash
# Replace the HyperFrames preview mix with the mastered voice + ducked score.
set -euo pipefail
cd "$(dirname "$0")/.."

MASTER="${1:?usage: mix.sh <rendered-master.mp4> <output.mp4>}"
OUT="${2:?usage: mix.sh <rendered-master.mp4> <output.mp4>}"

ffmpeg -y -hide_banner \
  -i "$MASTER" \
  -i assets/audio/vo.wav \
  -i assets/audio/bgm.wav \
  -filter_complex "[2:a]volume=0.25,highpass=f=55[bed];[bed][1:a]sidechaincompress=threshold=0.05:ratio=9:attack=20:release=450[ducked];[1:a][ducked]amix=inputs=2:duration=first:weights=1 0.65,loudnorm=I=-16:TP=-1.5:LRA=11[aout]" \
  -map 0:v:0 -map "[aout]" \
  -c:v copy -c:a aac -b:a 192k -ar 48000 \
  -movflags +faststart -shortest \
  "$OUT"
