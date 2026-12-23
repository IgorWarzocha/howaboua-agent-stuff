# Pi Codex Guardian

Rules for what your agent may do on its own. Block a command or a tool, have the agent ask you first, or let a model check the call.

```bash
pi install npm:@howaboua/pi-codex-guardian
```

You need the latest Pi. There are no rules until you add one, so nothing changes at first.

## Rules

Put them in `~/.pi/agent/pi-codex-guardian.json` for every project, or in `.pi/pi-codex-guardian.json` for one you trust. A project can only add rules, never loosen yours.

```json
{
	"rules": [
		{
			"pattern": "\\bgit push\\b",
			"action": "ask"
		},
		{
			"tool": "bash",
			"args": { "command": "\\brm\\b.*-rf" },
			"action": "review"
		},
		{
			"tool": "mcp__linear__*",
			"action": "block"
		}
	]
}
```

This asks you before any `git push`, has a model check `rm -rf` in `bash`, and blocks every Linear tool.

- `tool`: a tool's name, with `*` for anything. Leave it out to cover shell commands, whichever tool runs them.
- `pattern`: a regular expression for the command, or for the whole input of other tools.
- `args`: regular expressions for single arguments. All of them have to match.
- `action`: `block`, `ask` or `review`. If several rules match, the strictest wins.

Run `/guardian reload` after a change. If a rules file is broken, everything is held back until you fix it. `/guardian status` says what's loaded, and `/guardian off` turns the rules off for this session.

**Rules look at text.** `rm -rf` doesn't match `rm -r -f`, or a script that deletes files.

## When it asks you

You see the exact call and say yes or no, for that one call. Without a terminal to ask in, the call is blocked. So is one too long to show you whole.

## Choose the reviewer

At first, `review` uses Codex's own reviewer. That needs a ChatGPT sign-in and a chat on a Codex model. On other models the call is blocked.

To use another model, for every chat, add it to the global file:

```json
{
	"reviewer": { "provider": "anthropic", "model": "claude-haiku-5-5" },
	"rules": [{ "pattern": "\\bgit push\\b", "action": "review" }]
}
```

It reads your messages, the agent's text and the call. It allows the call, refuses it, or asks you when it isn't sure or can't answer.

Codex's reviewer also gets the agent's instructions and tool list. It can't look at images or audio, and gives up on very long chats. If it refuses after you switched models or resumed a session, ask the agent to try again.

Reviews use tokens. Whether Codex's own are free isn't clear, so don't count on it.

## Good to know

- It covers Pi's tools, and what the agent runs in cells with [Pi Codex Conversion](../codex-conversion). It doesn't cover commands you type yourself, other extensions or programs already running.
- It isn't a sandbox. A program that's allowed to run can do what it likes. For that, use [Pi Sandbox](../sandbox).
- When in doubt it holds back. An error, a timeout or a changed call counts as a no.
- If Pi runs on Bun, Node.js has to be on your `PATH`.
- [Guardian for Pi Roam](../../../roam/plugins/guardian) has its own rules.

[PROTOCOL.md](./PROTOCOL.md) describes how Codex's reviewer is called.
