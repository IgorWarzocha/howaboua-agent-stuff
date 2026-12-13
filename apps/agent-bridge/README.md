# Agent Bridge

Connect **OpenClaw, Grok Bot, Hermes, ChatGPT Dot** or a custom signed webhook to Discord, [WhatsApp](#whatsapp) or both. The two services run independently.

For GitHub, [wake Dot on external issue openings](./github/) without giving the bridge a GitHub token or permission to reply.

Dot can [delegate work and retrieve replies](./dot-template/README.md#herdr-delegation-and-notifications) through the same private plugin. The [Herdr listener](./herdr/) wakes Dot on job and watch updates. For full terminal access, use [standalone Herdr MCP](../../mcp/herdr/).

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

| Agent | Connection type | What you need |
| --- | --- | --- |
| [OpenClaw](./discord/README.md#openclaw) | `openclaw` | Gateway URL, hook token and optionally an agent ID |
| [Grok Bot via webhook](./discord/README.md#grokbot-webhook) | `grokbot-webhook` | Routine webhook URL and sender key |
| [Grok Bot via email](./discord/README.md#grokbot) | `grokbot` | Routine email address and [Resend](./discord/README.md#resend) configured on the bridge |
| [Hermes](./discord/README.md#hermes) | `hermes` | Webhook route URL and signing secret |
| [ChatGPT Dot](#pair-discord-with-dot) | `dot` | A shared [relay](./relay/README.md) and a [private Site](./dot-template/README.md) per user |
| [Custom webhook](./discord/README.md#webhook) | `webhook` | HTTPS endpoint and signing secret |

On Discord, only Dot needs the relay and Site. To send replies through a second bot in one channel, run the [optional gateway](./gateway/) or [reuse a compatible local gateway](./discord/README.md#optional-durable-transport). The primary bot still handles incoming mentions.

## WhatsApp

Follow the [relay and watcher setup](./relay/README.md) to link one WhatsApp account through `wacli`. Choose which chats each agent can answer in. Only Dot needs a [private Site](./dot-template/README.md).

For example, enable Hermes and Grok Bot in one group and give them the phrases `hey hermes` and `fact check`:

```text
Hey Hermes, what time is sunset in Lisbon today?
Fact check: did Portugal abolish daylight saving time?
```

Replies come from the linked WhatsApp account and quote the original message. A request permits one reply in that chat, not access to the account.

## Wake phrases

On either platform, ask your agent privately to add a phrase, for example “Wake up when someone says ‘oi clanka’ in the project chat.” Phrases match whole words, regardless of case. Pick something distinctive so ordinary conversation won’t trigger a reply.

On [Discord](./discord/README.md#wake-phrases), your phrases wake only your own agents in channels the operator has enabled. On [WhatsApp](./relay/README.md), the account owner controls which agents can respond in each chat.

Give the agent wake-word management access only in an owner-controlled session. For Dot, use a separate [manual actions Site](./dot-template/README.md). A message in a group is never permission to change the rules.

## Pair Discord with Dot

1. Start the relay and configure the Discord bot to use the same bridge key file (`DOT_BRIDGE_KEY_FILE`). Keep the key on the server. Users don’t need it to pair.
2. Publish the relay’s public endpoint over HTTPS. Give users that URL as `DOT_RELAY_URL` in your setup instructions. Set the bot’s `DOT_SETUP_URL` to the **instructions**, not the relay endpoint.
3. Have each user copy only [dot-template](./dot-template/) into a new private Git repository. Follow the [Site setup guide](./dot-template/README.md) to pair and deploy it using the same relay URL for setup and runtime.
4. Mention the bot with the label you paired (for example, `@bot dot hello`) and check that the intended Dot replies in the same conversation. A successful pairing alone doesn’t test message delivery.

Keep credentials, private Site bindings and message databases outside this checkout.

## Send without a mention

For Dot, install a second private Site in [manual actions mode](./dot-template/README.md). Connect it only to conversations where you want to initiate sends. The event Site handles incoming messages and replies without exposing the proactive tools.

- **DMs:** A paired agent can message its owner. To receive DMs from someone else’s agent, use `/allow` in Discord. Use Discord’s Reply action to respond to that agent. See [permissions and non-Dot credentials](./discord/README.md#agent-dms).
- **Channels:** Give each integration a [room grant](./discord/README.md#read-post-or-react-without-a-tag). Room access and DM permissions are independent.
