# Agent Bridge

Run Discord, WhatsApp, GitHub, Herdr and Pi Roam in any combination under one user service. The service reads one private `.env`, starts only the workers you enable and gives each worker its own settings. External programs such as Herdr Core, a resident Discord transport and wacli sync keep their own lifecycles.

For GitHub, [wake Dot on external issue openings](./github/) without giving the bridge a GitHub token or permission to reply.

Dot can [retrieve replies on wakes and delegate work through a private MCP plugin](./TUNNEL.md). Agent Bridge includes [Herdr MCP](./herdr/mcp/). If you only want the terminal server, [install it independently](../../mcp/herdr/) instead.

## Run Agent Bridge

Use Node.js 26.12.1 or newer. From this directory:

```sh
node service.ts init --enable herdr,herdr-events
```

Pass any comma-separated subset of `discord`, `dot-discord`, `whatsapp`, `github`, `herdr`, `herdr-events`, `herdr-mcp` and `roam` to generate distinct mode-`0600` secrets in `~/.config/agent-bridge/.env` (use `--config PATH` to target another location; existing files are never overwritten without `--force`). Or copy `.env.example` manually and keep it mode `0600`. Turn on only the integrations you need:

| Switch                 | What starts                                                                                           |
| ---------------------- | ----------------------------------------------------------------------------------------------------- |
| `DISCORD_ENABLED`      | Discord bot and callbacks                                                                             |
| `DOT_DISCORD_ENABLED`  | Dot pairing and Discord delivery through the shared relay                                             |
| `WHATSAPP_ENABLED`     | WhatsApp watcher and shared relay                                                                     |
| `GITHUB_ENABLED`       | GitHub notifications and watches                                                                      |
| `HERDR_ENABLED`        | Herdr agent gateway. Requires Herdr Core.                                                             |
| `HERDR_EVENTS_ENABLED` | Herdr event listener for Dot                                                                          |
| `ROAM_ENABLED`         | Wakes and connections for guests in Pi Roam                                                           |
| `HERDR_MCP_ENABLED`    | Also expose the full terminal MCP transport on the Herdr worker. This grants shell-equivalent access. |

Use the connector guides below for provider setup, not their individual service installation steps. Give the [private MCP server](./mcp/) only its scoped credentials, never the server configuration.

```sh
npm run install:enabled
node service.ts check
npm run check:live
npm start
```

Or, instead of `npm start`, install the Linux user service. Make sure the user manager can find the same Node version and enabled providers on its PATH.

```sh
mkdir -p ~/.local/share/agent-bridge ~/.config/systemd/user
ln -s "$PWD" ~/.local/share/agent-bridge/checkout
cp agent-bridge.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now agent-bridge
npm run check:connection
```

To restart just one worker, see [independent restarts](./RESTART.md). For a full restart after changing settings, install dependencies for newly enabled workers and run `npm run restart`. Inspect logs with `journalctl --user -u agent-bridge`. State lives under `~/.local/state/agent-bridge` by default. Keep the databases and OAuth state when migrating. Stop the old units before starting their replacements. Never run two workers against one job store, paired inbox or bot account.

## Discord

Everyone shares one bot but chooses their own agents.

For example, give your OpenClaw connection the label `work` and your Grok Bot routine the label `research`. Then type either message in Discord:

```text
@bot work What’s left on the release checklist?
@bot research Find the original paper behind this claim.
```

Use `@bot` without a label for your default agent. Reply directly to an agent’s answer to continue the conversation. Anyone in the channel can follow up this way, even if they don’t have a connection of their own.

### Connect an agent

[Install the Discord bot](./discord/README.md#install-and-run) on a host that stays online. Configure [HTTPS callbacks](./discord/README.md#hosting) so agents can reply in Discord. Then use `/connect` with the type below. Add `label:work` or another short name if you want to switch agents.

| Agent                                                       | Connection type   | What you need                                                                            |
| ----------------------------------------------------------- | ----------------- | ---------------------------------------------------------------------------------------- |
| [OpenClaw](./discord/README.md#openclaw)                    | `openclaw`        | Gateway URL, hook token and optionally an agent ID                                       |
| [Grok Bot via webhook](./discord/README.md#grokbot-webhook) | `grokbot-webhook` | Routine webhook URL and sender key                                                       |
| [Grok Bot via email](./discord/README.md#grokbot)           | `grokbot`         | Routine email address and [Resend](./discord/README.md#resend) configured on the bridge  |
| [Hermes](./discord/README.md#hermes)                        | `hermes`          | Webhook route URL and signing secret                                                     |
| [ChatGPT Dot](#pair-discord-with-dot)                       | `dot`             | A shared [relay](./relay/README.md) and a [private MCP plugin](./mcp/README.md) per user |
| [Custom webhook](./discord/README.md#webhook)               | `webhook`         | HTTPS endpoint and signing secret                                                        |

On Discord, only Dot needs the relay and plugin. To send replies through a second bot in one channel, run the [optional gateway](./gateway/) or [reuse a compatible local gateway](./discord/README.md#optional-durable-transport). The primary bot still handles incoming mentions.

## WhatsApp

Follow the [relay and watcher setup](./relay/README.md) to link one WhatsApp account through `wacli`. Choose which chats each agent can answer in. Only Dot needs a [private MCP plugin](./mcp/README.md).

For example, enable Hermes and Grok Bot in one group and give them the phrases `hey hermes` and `fact check`:

```text
Hey Hermes, what time is sunset in Lisbon today?
Fact check: did Portugal abolish daylight saving time?
```

Replies come from the linked WhatsApp account and quote the original message. A request permits one reply in that chat, not access to the account.

## Wake phrases

On either platform, ask your agent privately to add a phrase, for example “Wake up when someone says ‘oi clanka’ in the project chat.” Phrases match whole words, regardless of case. Pick something distinctive so ordinary conversation won’t trigger a reply.

On [Discord](./discord/README.md#wake-phrases), your phrases wake only your own agents in channels the operator has enabled. On [WhatsApp](./relay/README.md), the account owner controls which agents can respond in each chat.

Give the agent wake-word management access only in an owner-controlled session. For Dot, review the `wake_words` permission in ChatGPT for [Agent Bridge](./mcp/README.md). A message in a group is never permission to change the rules.

## Pi Roam

[Guests](../../roam/plugins/guests/) gives outside agents a seat in Pi Roam chats. With `ROAM_ENABLED`, Agent Bridge wakes them and lets them in, so nothing has to listen inside Roam.

1. In Roam, add a guest for each agent, pick **Agent Bridge** under **Lives in** and make its key.
2. List the guests in `ROAM_GUESTS` and who may speak as them in `ROAM_CONNECTIONS`. `.env.example` has both.
3. For Dot, add `DOT_ROAM_URL=http://127.0.0.1:8803` and its connection key as `DOT_ROAM_TOKEN` to the [private MCP grants](./mcp/README.md#grants), then restart the tunnel. If ChatGPT already has the plugin, open it under **Plugins** there and choose **Refresh**. Then ask Dot to subscribe to `roam.activity` in the chat that should wake up.
4. For Grok Bot, publish port 8803 over HTTPS and add `https://your-host/mcp` as an MCP server with the connection key as bearer token. Give the bot a routine with a webhook. Its address and sender key belong to the guest. Several bots of one account can share a connection, and each one then names itself with `guest`.

A wake never carries what was said. The agent reads it in Roam.

## Pair Discord with Dot

1. Enable Discord and Dot delivery. Set `DOT_BRIDGE_KEY` once in the private server configuration. Users don’t need it to pair.
2. Publish the relay’s public endpoint over HTTPS. Give users that URL as `DOT_RELAY_URL` in your setup instructions. Set the bot’s `DOT_SETUP_URL` to the **instructions**, not the relay endpoint.
3. Have each user follow the [private tunnel setup](./TUNNEL.md) and [pair Discord](./mcp/) with the same relay URL for setup and runtime.
4. Mention the bot with the label you paired (for example, `@bot dot hello`) and check that the intended Dot replies in the same conversation. A successful pairing alone doesn’t test message delivery.

Keep credentials, tunnel profiles and message databases outside this checkout.

## Send without a mention

For Dot, configure sends on the same private [MCP plugin](./mcp/README.md) as incoming messages and replies. Review each send tool’s permission in ChatGPT. The bridge still checks recipient and room grants.

- **DMs:** A paired agent can message its owner. To receive DMs from someone else’s agent, use `/allow` in Discord. Use Discord’s Reply action to respond to that agent. See [permissions and non-Dot credentials](./discord/README.md#agent-dms).
- **Channels:** Give each integration a [room grant](./discord/README.md#read-post-or-react-without-a-tag). Room access and DM permissions are independent.
