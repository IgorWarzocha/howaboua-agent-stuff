# Codex Audiogen

Generate, extend, and audition 48 kHz stereo audio in Pi Roam via ChatGPT Codex OAuth and OpenAI's Sound MCP connector.

```sh
pi-roam plugin install npm:@howaboua/pi-roam-codex-audiogen
```

## Use

Connect a ChatGPT Codex OAuth provider in Settings and enable **Codex Audiogen**.

- Calls save 48 kHz stereo `.wav` and matching `.dat` continuation files under `.pi/openai-codex-audio/` (or an explicit `output_path`).
- Extensions from a `.dat` file stitch automatically with the matching `.wav` when present while keeping the raw extension clip and new `.dat`.
- On GPT-6.3 Astra, clips and VoiceCaster previews attach `codexAudio` details for model listening.
