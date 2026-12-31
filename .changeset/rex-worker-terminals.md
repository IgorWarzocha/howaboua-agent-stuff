---
"@howaboua/pi-shepherdr": minor
---

**BREAKING**

- Remote Herdr Core spawns now read the target machine's `profile.json` and ignore the controller's active `/mode`. Remote workers may change model, and custom roles that exist only on the controller must be created on the target machine.

**FEATURES**

- Pi workers can join the controller’s server Board. Claude Code and Antigravity workers confirm access through both their hook and MCP before receiving the assignment.

- Start Rex workers in minimized floating layers by default, or choose a separate tab. From Rex, select a remote Herdr Core machine with `core:<name>` or its Core ID. Existing Rex names still select Rex.
- Launch Antigravity and Claude Code workers on local Core, local Rex, or remote Rex through Agent Comms Hub (server mode or local SQLite fallback) with stock `agent-comms` hooks, idle composer wakes, explicit task completion, and Swarm TUI participation in both native and server Board modes.
- Pass `--model` and `--effort` separately to Antigravity (supporting gateway-prefixed Gemini IDs and gateway `/model` screens) and fail fast on Antigravity or Board-linked Claude workspace trust or first-run onboarding prompts.
- Route remote Rex workers to a Hub via target-local `hubId` entries in `~/.agents/howaboua-agent-comms/client.json` (supporting SSH or FRP loopback tunnels without exposing controller URLs).
- Address external workers by name, mute automatic Stop reports without losing `read latest`, and delegate tasks with optional `wait: true` settled by explicit completion or verified process exit.
- `/mode` supports external harness targets (`agy/<model>:<effort>`, `claude/<model>:<effort>`) and harness-scoped wildcards (`pi/*`, `agy/*`, `claude/*`) while keeping `main`, `all`, and `roles` Pi-only.
