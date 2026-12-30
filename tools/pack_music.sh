#!/bin/sh
# Packs a seamless loop for the game: tools/pack_music.sh <loop.flac>
# Half a second of the other end stands on each side, so that a decoder may add
# or cut some silence and the loop stays without a gap. See `MUSIC` in sound.ts.
set -eu
seconds=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$1")
last=$(echo "$seconds - 0.5" | bc)
ffmpeg -v error -y -ss "$last" -i "$1" -i "$1" -t 0.5 -i "$1" \
  -filter_complex "[0:a][1:a][2:a]concat=n=3:v=0:a=1" \
  -map_metadata -1 -c:a libmp3lame -b:a 128k game/public/music/lamps.mp3
echo "one pass: $seconds s"
