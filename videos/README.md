# Howaboua videos

Use `pi-674-notebook` for a new square film. In its `composition/` directory:

- Edit scenes and timings in `build.py`, animation cues in `motion.js`, and the layout in `style.css`. The HTML is generated.
- Reuse the wordmark, SVG robot, grid and palette. The theme and favicon come from howaboua.dev. Gabarito Black and Atkinson Hyperlegible Bold include their OFL licences.
- Run `bash render.sh` with Bun, Python 3, Chromium and FFmpeg installed. It checks the composition, takes snapshots and renders the MP4 one directory up. Change the output name for the next film.
- The music file stays local. On a fresh checkout, set `MUSIC` to the path of a licensed MP3. The original cut uses ende.app’s Happy Beats / Business Moves Vol. 10 at 110 BPM. The two Kenney effects are CC0: UI click2 and impactSoft_medium_004. Adjust `mix.sh` for new cue times.

## Pi #674: Notebook

The dialogue is illustrative. The agent-side code and data come from a replay using the built Psychoscript Notebook client and the native shell bridge. The two processes use the same session ID and an isolated checkpoint directory. No live model or interactive Pi session is required.

After building Codex Conversion, run this from `videos/pi-674-notebook/` to compare the results with the film’s trace:

```sh
dir=$(mktemp -d)
{ node replay.mjs "$dir" first && node replay.mjs "$dir" next; } | diff - trace.jsonl
```

The first cell reads `comparison.csv` once and counts the 94 local timing comparisons. These include warm medians, first calls and individual indexing measurements, not 94 independent end-to-end tests. The next cell uses the restored rows to look up the 4,000-message History result without another shell call.

## Pi #674: original cut

The charts compare main (79126405) with dev (59e9fa9c) on Node 26.15.0. Each number is the median of 21 warm calls to the Pi query executor using synthetic sessions. History searched 4,000 messages for one occurrence of “saffron” (30.50674 → 0.91812 ms). Notes read one path among 100 notes with 20 revisions each and 10,000 messages (17.9945 → 0.4828 ms). Ratios use unrounded medians. The search and checkpoint scenes are illustrations, not terminal recordings.
