#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if [[ ! -f assets/gsap.min.js ]]; then
  curl -fsSL https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js -o assets/gsap.min.js
fi
echo '92bb9a96476f983d212a2bc4f54c889039c1696dd4461d40a736860938570fbb  assets/gsap.min.js' | sha256sum -c -
if [[ ! -f assets/music.mp3 ]]; then
  cp "${MUSIC:?Supply a licensed 31s or longer music bed}" assets/music.mp3
fi
bash mix.sh
python3 build.py
hf() { bunx hyperframes@0.10.46 "$@"; }
hf check
hf snapshot --at 0,2,5,7.7,11,15,20,25,29
hf render --quality high --fps 30 --workers 4 --output ../Howaboua-Pi-674.mp4
