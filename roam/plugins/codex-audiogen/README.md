# Codex Audiogen

Generate, extend, and audition 48 kHz stereo audio in Pi Roam via ChatGPT Codex OAuth and OpenAI's Sound MCP connector.

```sh
pi-roam plugin install npm:@howaboua/pi-roam-codex-audiogen
```

## Use

Connect a ChatGPT Codex OAuth provider in Settings and enable **Codex Audiogen**.

- Clips stay in the session as Audio Things. Choose **Open audio** to listen or **Download WAV** for a 48 kHz stereo copy.
- If you see **Continuation latents saved**, ask to extend the clip in this session. You don’t need to download it first.
- On GPT-6.3 Astra, clips and VoiceCaster previews attach `codexAudio` details for model listening.
