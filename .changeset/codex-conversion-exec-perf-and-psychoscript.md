---
"@howaboua/pi-codex-conversion": minor
---

- Added **Psychoscript Code** and **Psychoscript Notebook** execution modes in `/codex` settings, running confined in-process JavaScript and erasable TypeScript sessions with durable checkpoints, cooperative concurrent cells, and automatic disk offloading for cold large bindings.
- Sped up TS Notebook, VM Code, and Code execution (~3–4x lower cell latency, ~70% less CPU, and 30–75x faster on storage-heavy TypedArray, large-array, live-only, and pinned-dataset sessions) while fixing a VM Code worker heap leak and a busy-loop on never-settling promises.
