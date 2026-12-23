# @howaboua/pi-extensions

The general-purpose extension bundle from this repository.

## Install

```bash
pi install npm:@howaboua/pi-extensions
```

## Included extensions

- `pi-agent-comms`: notes that survive a fresh context, searchable history and a shared board for agents
- `pi-ask`: interactive decisions, review triage, human handoffs, and optional `/fold` and `/grill` prompts
- `pi-better-skills-tool`: finds skills by category instead of listing them all in the prompt
- `pi-github-watch`: wakes the agent for pull request feedback, issue replies and finished Actions runs
- `pi-gpt-switcher`: `/sol`, `/terra`, `/luna` and `/astra` shortcuts for Codex models with configurable reasoning defaults
- `pi-reactions`: configurable reactions to Pi replies
- `pi-shepherdr`: Herdr-native multi-agent orchestration
- `pi-subdir-agents`: nested `AGENTS.md` guidance
- `pi-suggestions`: next-prompt drafts
- `pi-unicode-charts`: terminal-native Unicode charts for Pi Markdown
- `pi-live-voice`: voice calls and dictation with OpenAI, Grok or Gemini, and a remote for your phone

Shepherdr requires Herdr Core and Pi running in a Core terminal. See the [Shepherdr installation guide](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/main/pi/extensions/shepherdr#install).

`pi-browser`, `pi-cache-hit-predictor`, `pi-codex-conversion`, `pi-codex-provider`, `pi-codex-web-run`, `pi-codex-imagegen`, `pi-google-interactions-provider-beta` and `pi-grok-tools` are not included. Install them separately for logged-in browser access and provider integrations.

`pi-mcp`, `pi-chatgpt-sites`, `pi-codex-guardian`, `pi-observatory` and `pi-sandbox` are also separate installs. They provide more of MCP than Pi’s built-in client, Sites management, tool approval reviews, session dashboards, and local VMs with app previews.

`pi-pet` is a standalone install: `pi install npm:@howaboua/pi-pet`. `pi-live-voice` replaces the retired `pi-gippity-control` and `pi-grok-realtime` packages.

Installing this bundle loads every extension above. Agent Comms, Subdir Agents and Better Skills can stay installed on their own too. Only one copy runs. Update both. Install individual packages instead if you only want part of the set.
