---
"@howaboua/pi-observatory": patch
---

- Speeded up session indexing and dashboard queries with bounded source-record caching, lazy recipe extraction, file-watch-based live discovery, and indexed columns for cache analytics.
- Moved live Pi telemetry recording to a non-blocking async queue with compact serialization so tool calls no longer stall the Pi event loop.
