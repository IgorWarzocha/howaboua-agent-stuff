# Codex Audiogen

Generate, extend, and audition stereo WAV audio clips via Codex Sound as native session Audio Things (`howaboua.audiogen.audio`). Works in machine-less sessions without needing local disk storage.

## Tools

- `howaboua__audiogen__settings__status` (read-only, always available when held): checks `enabled`, `codexReady` (signed-in Codex OAuth provider), `canCreateAudio`, and `hasEnvironment`.
- `howaboua__audiogen__settings__audiogen`:
  - Call `{}` for the full action/parameter schema.
  - `generate`, `extend`, `result`, and `voice` (`include_preview: true`) save clips as session **Audio Things** and return an **Audio Thing ID** (optional `params.name` without `.wav`).
  - `extend` accepts `params.source_audio_id` (an Audio Thing ID with saved continuation latents) or `params.voice_id` (or `params.source_state_path` when an execution environment is attached). Extending by `source_audio_id` automatically stitches the new segment onto the original clip.
  - `export` (`{ audio_id, export_path }`) explicitly writes a `.wav` file to disk when an execution environment is attached (refuses overwriting existing files). Optional `params.export_path` on `generate`/`extend`/`result` also exports the resulting `.wav`.

## Listening and `@`-mentions

People can open any Audio Thing in the side pane to play or download the WAV, or `@`-mention an Audio Thing in chat so audio-capable models can hear it directly.
