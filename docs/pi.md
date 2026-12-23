# Pi extensions and skills

Use the latest release of Pi. Published packages can be installed individually or in a general-purpose bundle. Pick only what you need.

Pi packages run with your local permissions. Read the source before installing them.

## Bundles

| Package | Includes | Deliberate exclusions |
|---|---|---|
| [`@howaboua/pi-stuff`](../pi/bundles/stuff) | 10 general extensions and 18 shareable skills | Agent Comms, Browser, Sites, Observatory, Sandbox, Codex/Google/Grok extensions, nested AGENTS loader and Omarchy support |
| [`@howaboua/pi-extensions`](../pi/bundles/extensions) | 10 general extensions | Agent Comms, Browser, Sites, Observatory, Sandbox, Codex/Google/Grok extensions and nested AGENTS loader |
| [`@howaboua/pi-skills`](../pi/bundles/skills) | 18 shareable skills | Omarchy support |

```bash
pi install npm:@howaboua/pi-stuff
# or
pi install npm:@howaboua/pi-extensions
pi install npm:@howaboua/pi-skills
```

Pet is a standalone install. Follow its link in the extension list below.

`pi-codex-conversion` adapts Pi's tools and prompts for GPT/Codex models. `pi-codex-provider` adds Codex transport, native compaction and OpenAI controls to Pi. Install either on its own or both together. `pi-codex-web-run` and `pi-codex-imagegen` are separate because they use Codex endpoints and login. `omarchy-help` is separate because it targets Arch desktops configured with Omarchy.

Install `pi-browser` separately for logged-in browser control. The standalone `pi-subdir-agents` loader is also opt-in.

[Agent Comms](../pi/extensions/agent-comms) replaces Notes Compaction and Agent Board. It provides session notes, context rollover and boards. `/notes` and `/board` open settings. `/board viewer` opens the browser viewer. See the [migration steps](../pi/extensions/agent-comms#switching-from-notes-compaction-or-agent-board).

Install `pi-observatory` separately for local session usage, tool outcomes and custom collector dashboards. `/observatory` opens the viewer; `/observatory agent <scope>` asks your current agent to investigate recorded evidence.

`pi-sandbox` and `pi-chatgpt-sites` are also separate installs for local VMs and app previews, and ChatGPT Sites management.

Install `pi-codex-guardian` separately to block tool calls, approve them yourself or have a model check them, by rules you write. Its default reviewer requires a ChatGPT-backed Codex model and blocks tools when a review cannot be completed.

## Extensions

| Package | What it adds |
|---|---|
| [`pi-agent-comms`](../pi/extensions/agent-comms) | Session notes, shared-agent history, context rollover and agent boards with a read-only browser viewer |
| [`pi-ask`](../pi/extensions/ask) | Interactive user decisions, review triage, and human handoffs |
| [`pi-better-skills-tool`](../pi/extensions/better-skills-tool) | Progressive skill discovery in normal Pi, Code Mode, and Notebook Mode |
| [`pi-browser`](../pi/extensions/browser) | Logged-in browser control with local CDP sessions and SSH host routing |
| [`pi-cache-hit-predictor`](../pi/extensions/cache-hit-predictor) | Inline prompt-cache hit predictions when switching models or reasoning levels |
| [`pi-chatgpt-sites`](../pi/extensions/chatgpt-sites) | ChatGPT Sites management, committed-source saves and deployment |
| [`pi-codex-conversion`](../pi/extensions/codex-conversion) | Codex-shaped shell, patch, image inspection, and Code Mode tools for GPT/Codex models |
| [`pi-codex-guardian`](../pi/extensions/codex-guardian) | Guardian approval reviews before tool execution in native Pi, Code Mode, and Notebook Mode |
| [`pi-codex-provider`](../pi/extensions/codex-provider) | Codex WebSocket continuation, Responses Lite, native compaction, and OpenAI controls |
| [`pi-google-interactions-provider-beta`](../pi/extensions/google-interactions-provider-beta) | Google AI Studio and Google AI Ultra Interactions provider for Gemini 4 with `view_media` and cached system updates |
| [`pi-grok-tools`](../pi/extensions/grok-tools) | Web browsing, image understanding and image generation with a Grok subscription |
| [`pi-github-watch`](../pi/extensions/github-watch) | Opt-in notifications when GitHub issue or pull request comments arrive |
| [`pi-mcp`](../pi/extensions/mcp) | Current MCP in Pi: tasks, events, skills, apps and questions from servers |
| [`pi-gpt-switcher`](../pi/extensions/gpt-switcher) | `/sol`, `/terra`, `/luna` and `/astra` shortcuts for Codex models with configurable reasoning defaults |
| [`pi-codex-imagegen`](../pi/extensions/codex-imagegen) | Codex image generation and editing in normal Pi, Code Mode, and Notebook Mode |
| [`pi-observatory`](../pi/extensions/observatory) | Local session usage and outcome dashboard, custom collectors and on-demand agent investigations |
| [`pi-pet`](../pi/extensions/pet) | Animated companion miniapps for Pi Live Voice |
| [`pi-reactions`](../pi/extensions/reactions) | Configurable reactions to Pi replies, with optional shortcuts |
| [`pi-sandbox`](../pi/extensions/sandbox) | Persistent local VMs, guest commands, supervised services and app previews |
| [`pi-shepherdr`](../pi/extensions/shepherdr) | Herdr-native multi-agent orchestration |
| [`pi-subdir-agents`](../pi/extensions/subdir-agents) | Nested `AGENTS.md` context during repository discovery |
| [`pi-suggestions`](../pi/extensions/suggestions) | Opt-in next-prompt drafts with `/suggestions` model settings |
| [`pi-unicode-charts`](../pi/extensions/unicode-charts) | Terminal-native Unicode charts for Pi Markdown |
| [`pi-live-voice`](../pi/extensions/live-voice) | Unified realtime voice (OpenAI and Grok), dictation, custom voice tools, and LAN remote control for Pi |
| [`pi-codex-web-run`](../pi/extensions/codex-web-run) | Codex web search and navigation in normal Pi, Code Mode, and Notebook Mode |

## Retired extensions

These packages are deprecated on npm. Existing versions remain available. The links point to the source for the last published versions if you want to fork them.

| Package | Last published source | Current approach |
|---|---|---|
| `pi-auto-trees` | [0.1.19](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/d67cb69b22decc4ea024236ba59dc4ddae9a2334/packages/pi-auto-trees) | Notes-based compaction in [Agent Comms](../pi/extensions/agent-comms) |
| `pi-gippity-control` | [0.0.36](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/abba1eec9c96608463f595ea5e1301d14a4fbab2/packages/pi-gippity-control) | Unified OpenAI and Grok voice in [Pi Live Voice](../pi/extensions/live-voice) |
| `pi-grok-realtime` | [0.0.10](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/abba1eec9c96608463f595ea5e1301d14a4fbab2/packages/pi-grok-realtime) | Unified OpenAI and Grok voice in [Pi Live Voice](../pi/extensions/live-voice) |
| `pi-smart-btw` | [0.2.8](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/a6c908cf17ce92decc54a26f753bc6c6831695b7/packages/pi-smart-btw) | A separate Pi session for side questions |
| `pi-subagent-review` | [0.2.27](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/debd4aa3139a4fda993f9a5213cfa58eff6f21aa/packages/pi-subagent-review) | The `reviewer` profile in [Shepherdr](../pi/extensions/shepherdr) |

## Skills

| Package | Use it for |
|---|---|
| [`pi-skill-chrome-cdp`](../skills/chrome-cdp) | Inspecting and controlling a local Chrome-family browser through CDP |
| [`pi-skill-code`](../skills/code) | Reviewing, changing, researching, and delivering maintained code |
| [`pi-skill-foundations`](../skills/foundations) | Scoped agent guidance, clear communication, and reusable skill maintenance |
| [`pi-skill-harness-and-agent-engineering`](../skills/harness-and-agent-engineering) | Diagnosing, designing, auditing, and calibrating agent harnesses |
| [`pi-skill-omarchy-help`](../skills/omarchy-help) | User-level maintenance for Arch desktops configured with Omarchy |

Pi discovers installed skills automatically and loads them when a task matches. Use `/skill:<name>` when you want to invoke one explicitly.

## Source-only extensions

[`pi-chill`](../pi/extensions/chill) folds routine tool activity into expandable progress blocks. [`pi-pulses`](../pi/extensions/pulses) runs saved routines on demand or on a schedule. Both are installed from a checkout rather than npm and are not included in the bundles.

## Preview releases

The `core` and `dev` npm tags are opt-in test builds. They do not change `latest` or update the bundles. For example:

```sh
pi install npm:@howaboua/pi-shepherdr@core
```

Use `@latest` instead to return to the stable package. Restart participating Pi sessions after changing versions.

<details>
<summary>Publish a preview</summary>

From the reviewed commit, push an explicit tag for one package:

```sh
tag="core/pi-shepherdr/$(git rev-parse --short=12 HEAD)"
git tag "$tag"
git push origin "refs/tags/$tag"
```

Use `dev/<package>/<commit>` for the `dev` channel. GitHub Actions runs the selected package's publish hooks and publishes only that package. Its temporary version uses the next patch number plus the channel, workflow run, attempt and commit. Source versions, lockfiles and changesets are not committed or consumed. Stable releases still follow the Changesets workflow on `main`.

</details>

## Changelog

See [CHANGELOG.md](../CHANGELOG.md). Package-level changelogs remain beside packages that have them.

Extension updates use Pi's native notices on the next fresh launch. The first launch records installed versions silently. Use `collapseChangelog` in Pi's settings for condensed notices. Bundles show their combined changelog rather than separate notices for each bundled extension. Direct extension-file loads do not show package update notices. `/changelog` shows Pi's own history; use the links above for package history.

The old `howaboua-pi-stuff-changelog.json` state and its `suppress` preference are no longer read or migrated. Set Pi's `collapseChangelog` preference yourself if you want condensed notices. This condenses updates rather than hiding them.
