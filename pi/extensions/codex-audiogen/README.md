# @howaboua/pi-codex-audiogen

Generate and extend 48 kHz stereo audio (sound effects, ambience, instrumental music, and scripted speech) in Pi using ChatGPT Codex OAuth and OpenAI's Sound MCP connector.

## Install

```bash
pi install npm:@howaboua/pi-codex-audiogen
```

Requires a paid ChatGPT Codex OAuth sign-in (`/login openai-codex` or `@howaboua/pi-codex-provider`). Works regardless of which chat model is active and does not spend Codex model quota.

## Use

Ask the agent to generate sound effects, music, ambience, or voice lines, or to extend an existing `.dat` clip.

- Generated files save under `.pi/openai-codex-audio/` (or an explicit `output_path`) as `.wav` plus matching `.dat` continuation latents.
- Extensions from a `.dat` file automatically stitch with the matching base `.wav` when present while keeping the raw extension clip and new `.dat`.
- On GPT-6.3 Astra, generated clips and VoiceCaster previews attach audio so the model can listen directly.
- Custom voices created via `create_voice` persist in your workspace library and have no delete action; the agent asks before saving one.
