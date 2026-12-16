---
"@howaboua/pi-codex-conversion": minor
---

- Compare execution modes in `/codex` → **General**. Each mode now shows its capabilities and ratings for tool speed, compute speed, RAM efficiency and resilience.
- Added **Psychoscript Code** for confined JavaScript and **Psychoscript Notebook** for TypeScript syntax without type checking. Both move large idle bindings to disk. The notebook also supports durable checkpoints and concurrent isolated cells.
- Sped up TS Notebook, VM Code, and Code execution (~3–4x lower cell latency, ~70% less CPU, and 30–75x faster on storage-heavy TypedArray, large-array, live-only, and pinned-dataset sessions) while fixing a VM Code worker heap leak and a busy-loop on never-settling promises.
