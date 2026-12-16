---
name: pi-stuff-video
description: "Read before making or revising a video for this repository, including a PR or release clip for X."
---

Start from the approved `videos/pi-674-perf/` cut. Load an applicable video skill for HyperFrames and audio mechanics. Use this repo’s format, paths and editorial choices over generic marketing defaults. A request to add coverage during a video edit means change the film, not draft a post.

## Choose the story

Read the actual diff, changesets and PR evidence. Map each claim to a change or measurement before writing frames. Use product names from the repo. Write for people who run coding agents.

- Open on what changed and where. For a broad PR, give the scope and concrete outcomes, then group results by extension. Let the busiest tables hold longest. Close on useful changes that didn’t need a chart and the real PR link.
- Name the workload precisely enough to drop the defensive footnotes. Keep baseline, revisions, sample counts and methodology with the source evidence. Don’t turn local processing time into model latency. Keep slower results in the comparisons you show.
- Put the unit once: **Time (ms) | main | PR | Δ**. Show speed as baseline time divided by candidate time, e.g. **246×**. Rust below 1×. Check the ratios against the numbers on screen.
- Don’t narrate shell commands, invent a user dialogue or turn a broad release into a demo of one feature. A single-feature request can go deeper.

## Start a cut

For a revision, edit the current composition in place. For a new film run this from the repo root in Bash, replacing the slug. The explicit list leaves old evidence, generated HTML, music and render caches behind.

```bash
slug=pi-CHANGE-ME
src=videos/pi-674-perf
dst=videos/$slug
mkdir "$dst" && mkdir "$dst/composition" &&
  cp "$src/.gitignore" "$dst/" &&
  cp "$src"/composition/{build.py,style.css,clawa.webp,sound.py,render.sh,hyperframes.json,package.json} "$dst/composition/"
```

Keep films one directory below `videos/`. The renderer sources fonts and theme from `videos/pi-674/composition/assets/`. In the new composition:

1. Replace the entire `pages` list in `build.py` and the output filename in `render.sh`. Each page gives start seconds, title, subtitle, rows and optional note. Use pairs for changes and triples for timings. One to three timings get bars, longer sets get a table. Use positive millisecond strings. Don’t mix row shapes on a page.
2. Keep the square layout in `style.css`: cream titles, rust subtitles, muted baseline, blue gains. No site navigation, extra masthead or invented category labels. Align Clawa’s visible ears and paws to the two-line heading, clear of the data. Use the full-size atlas and absolute poses so seeking works. Retime blinks, last-slide jump and farewell with the cuts.
3. The reference runs 44 seconds. Keep the original `sound.py` score for revisions. For fresh music, favour loose hand percussion, drifting oscillators and tape wobble over a rigid trance kick. If duration changes, match the score, audio and main durations, last page, gestures and fade. Update snapshot times in `render.sh` to land inside every settled scene.

## Render and deliver

Run `bash render.sh` inside the composition with Bun, uv, Python 3, Chromium and FFmpeg available. For visual-only iterations after setup, run `python3 build.py` then `bunx hyperframes@0.10.46 snapshot --at <comma-separated-seconds>`. Edit the sources, never generated `index.html`.

Inspect every page at phone size, including longest labels, Clawa’s edges, column alignment and the footer. Check the finished MP4 with `ffprobe`: 1080×1080 H.264, 30 fps, stereo AAC, matching durations. Check opening, transitions and tail in the actual encode. Preserve the audio stream on visual-only edits. Keep editable inputs under version control and rendered media ignored. Deliver to the requested destination, verify the transferred checksum and report the path.
