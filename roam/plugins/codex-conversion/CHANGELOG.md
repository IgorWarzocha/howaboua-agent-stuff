# Changelog

## [0.1.0]

- Added `apply_patch` tool over `ExecutionEnv` with Codex Begin/End Patch syntax.
- Folded in `view_media` (images, audio, video via `WorkerRuntime.images` and `ffmpeg`/`ffprobe`) with image-blocking and binary path settings.
- Folded in Psychoscript Code (`exec`, `wait`, `bindings`) and Psychoscript Notebook (`exec`, `wait`, `notebook`) behind a selectable execution mode with `allowShell`, `yieldMs`, and post-commit `store.markClean()`.
- Added cache-safe auto reasoning (`change_reasoning` tool and `GenerationTask.onRunEnd` restoration persisted via `AutoReasoningDoc`).
- Added static runtime guidelines adapted to the active execution mode and enabled tools (plain and compact modes, referencing `view_media`).
- Added model scope (`all`, `automatic`, `selected`) and per-model `provider/modelId` overrides.
- Added append-only periodic UTC time reminder hook (`GenerationTask.afterTools`) with restart-safe history check.
- Added native Pi Roam Settings UI and upgraded `SettingsValue` storage to version 2 with v1 migration.
