# Pi Codex Provider

Codex models with the things Codex does and Pi doesn't: faster turns, encrypted compaction, Persistent mode, and a look at what's left of your limits. Pi keeps its own tools and prompts.

```bash
pi install npm:@howaboua/pi-codex-provider
```

You need the latest Pi and Node.js 22.19 or newer. Pick an OpenAI Codex model and open `/openai-codex`. It uses the login you already have. Add [Pi Codex Conversion](../codex-conversion) if you also want Codex's tools.

New installs start with the settings I recommend. Run `/openai-codex recommended` to go back to them. It shows what would change and asks first.

For audio, select **GPT-6.3 Astra**. To record a message from your computer or phone, turn on **Native Audio Dictation** in [Pi Live Voice](../live-voice#send-a-recording-to-astra). To ask Astra to listen to an existing file by path, install [Pi Codex Conversion](../codex-conversion).

If audio exceeds the combined limit, Pi trims clips Astra has already heard. Ordinary turns favour recent clips. OpenAI V2 compaction drops those first to keep more of the prompt eligible for cache reuse. Ask Astra to read a file again if you need it later.

## Persistent mode

On **GPT-6.3 Astra** through Codex, use `/persistent` to toggle the mode or set it explicitly with `/persistent on` and `/persistent off`. To switch it on and start work in one step, give it a task:

```text
/persistent Monitor the build until it finishes. Investigate any failures and report the result.
```

With [Pi Codex Conversion](../codex-conversion) installed, `/persistent` works on any model, and you stay on the one you picked. Without it, the command switches to Astra.

Persistent gives the agent a rolling 24-hour working budget and an interruptible sleep tool. It can use more quota. Keep Pi running. A final answer ends the turn. To change modes during a run, stop the turn first.

The choice follows the current session branch through compaction and resume. Without Pi Codex Conversion, other models pause it. New sessions and forks start with it off. Turning it off restores your selected thinking level.

## OpenAI controls

- **Intelligent prewarming:** prepares your next turn before you send it. On by default.
- **Fast Mode:** choose off, priority processing, or Ultrafast independently for Astra, Sol, Terra, and Luna. GPT-6.3 Astra uses priority processing when you select Ultrafast. Availability depends on the model and account.
- **Daybreak:** use your Codex account's Daybreak access without changing the selected model. Requests stop when support cannot be confirmed. See [OpenAI's Daybreak guide](https://developers.openai.com/api/docs/guides/daybreak).
- **Verbosity:** set the preferred detail of answers without changing reasoning effort. Outside Codex, **Verbosity outside Codex** applies it to preferred GPT models, all OpenAI Responses models, or selected models only. It inherits your former combined setting independently of the toolkit's scope.
- **Responses Lite (custom routes):** use OpenAI's lighter Responses request format on custom endpoints with **Codex features (this model)** enabled.

Choose **Global** or **This project** to edit settings for that scope. Changes are saved to `pi-codex-provider.json` in your Pi agent directory or the trusted project's `.pi/` directory. Within a scope the new file overrides legacy values. Trusted project settings override global settings.

## Context management

Choose under `/openai-codex context`:

| Method         | What survives compaction                                             |
| -------------- | -------------------------------------------------------------------- |
| **Pi summary** | A readable summary. Default.                                         |
| **Codex V2**   | An encrypted OpenAI checkpoint and recent user messages.             |
| **Both**       | The checkpoint plus a readable summary, at extra summarisation cost. |

**Kept user messages** sets a budget of 8k, 16k, 32k or 64k tokens for recent user messages kept verbatim alongside an encrypted checkpoint. The default is 16k. This is not the total context limit.

**Model context windows** lets you override local context window sizes for Codex models in Pi's `models.json` (saved globally).

Codex V2 and Both require Codex or a custom model with **Codex features (this model)** enabled. **Choose Both before creating a checkpoint you need on a different provider or without the provider extension.** If you already have an encrypted-only checkpoint, convert it to a Pi summary before switching. Other routes use Pi summary without erasing your saved method.

For notes, history, context-window rollover, and shared agent context, use [Agent Comms](../agent-comms/docs/NOTES.md).

## Cache and diagnostics

Pi's footer shows cache percentage. Enable **Codex diagnostics** under `/openai-codex openai` for connection status:

| Status           | Meaning                                                   |
| ---------------- | --------------------------------------------------------- |
| `HIT • WS delta` | Cached input reported and only continuation input sent    |
| `HIT • WS full`  | A full request was needed, but the prompt cache still hit |
| `MISS`           | No cached input reported                                  |
| `WS retry`       | Retrying the WebSocket connection                         |
| `WS → SSE`       | Switched to SSE after WebSocket recovery                  |

**Prompt caching and WebSocket continuation are separate.** A full request can still hit the cache.

**Status + log** writes diagnostic files to `~/.pi/agent/pi-codex-logs/`. They include usage, timings, retries and safe error metadata, but exclude prompts, tool arguments, images and credentials. These logs are useful when reporting a problem.

**Keepalive uses quota while idle and does not guarantee cache retention.** It is off by default. Astra, Sol and Terra offer per-project request intervals of 25 or 55 minutes. Luna has a global duration of 5, 10 or 15 minutes, with requests every 2.5 or 4.5 minutes until that duration expires.

## Usage and quota

`/openai-codex usage` shows recorded tokens, API-equivalent spend, Codex limits and reset credits. These dollar values are estimates, not subscription charges. Quota shares are approximate because other apps and devices can use the same allowance. Renamed providers and custom endpoints carry an accuracy warning.

`/openai-codex usage analyse` asks your agent to inspect longer-term trends and reasoning levels. Tracking is local and stores no conversation content. The first view imports available session costs, but cannot recover missing calls or exact historical reset times.

When ordinary quota runs out, eligible accounts may receive **Luna Reserve**. The extension switches only after backend authorisation and asks you to send `continue`. Reserve never spends a reset credit. Your original model returns after ordinary quota recovers, unless you choose another model first.

### Expiring reset credits

In `/openai-codex openai`, set **Auto-redeem resets** globally. **Pi** (default) redeems while Pi is open. **Off** cancels scheduled resets. **System** schedules a job that can run after Pi closes. Set **Before expiry** to 1 hour, 30 minutes, 15 minutes (default) or 5 minutes. If you enable it inside that window, Pi attempts redemption immediately, regardless of quota left.

Pi discovers credits at startup, when you enable scheduling and through usage updates. It doesn't poll while closed. Each job targets one credit on the original account. If the saved OpenAI Codex access token has expired, the job asks Pi to refresh it, even when Pi is closed. A failed refresh, a sleeping machine or a stopped scheduler can cause a missed reset.

System uses a Linux systemd user timer, a macOS launchd calendar job (rounded up to the next minute) or Windows Task Scheduler. The user scheduler must be running. Reopen Pi after a reboot, logout or moving the extension to restore missing jobs. Switch to Off before uninstalling.

## Models and providers

The provider follows Pi's model catalogue. Responses Lite and live reasoning adjustments depend on the selected model and route.

For a compatible custom `openai-responses` model, select it in Pi, then turn on **Codex features (this model)** under `/openai-codex openai`. This enables provider features such as Codex V2 compaction for that model. Turn on **Responses Lite (custom routes)** only if your endpoint supports Lite. Toolkit model scope in `/pcc` does not grant these capabilities.

## Upgrading from combined Pi Codex Conversion

- Install `pi-codex-provider` before resuming a session with a Codex V2 checkpoint.
- If you keep Pi Codex Conversion, update it to the toolkit-only release before reloading Pi with both packages. The older combined release already registers a Codex provider.
- Existing provider settings in `pi-codex-conversion.json` are read automatically. No manual copy is needed. Sessions configured for legacy Notes continuity still require Agent Comms.
- Some older Codex sessions saved `exec` calls without recording whether they used grammar or JSON input. Replay and native compaction preserve the old toolkit interpretation for ambiguous calls that match that shape, while identifiable JSON calls stay JSON.

## Licence

MIT.
