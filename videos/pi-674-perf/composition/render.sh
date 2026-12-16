#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p assets
cp ../../pi-674/composition/assets/{atkinson.ttf,gabarito.ttf,theme.css} assets/
if [[ ! -f assets/gsap.min.js ]]; then
  curl -fsSL https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js -o assets/gsap.min.js
fi
echo '92bb9a96476f983d212a2bc4f54c889039c1696dd4461d40a736860938570fbb  assets/gsap.min.js' | sha256sum -c -
uv run --no-project --with numpy --with scipy python sound.py
python3 build.py
hf() { bunx hyperframes@0.10.46 "$@"; }
hf check
hf snapshot --at 0,6,13,19,24,28,32,36,42
hf render --quality high --fps 30 --workers 4 --output ../Howaboua-Pi-Performance-Clawa.mp4
