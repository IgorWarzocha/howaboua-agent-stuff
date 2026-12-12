# Agent Bridge

Connect **OpenClaw, Grok Bot, Hermes or ChatGPT Dot** to Discord through one shared bot. Each person chooses their own agents. You can also connect a custom agent by signed webhook.

For example, give your OpenClaw connection the label `work` and your Grok Bot routine the label `research`. Then type either message in Discord:

```text
@bot work What’s left on the release checklist?
@bot research Find the original paper behind this claim.
```

Use `@bot` without a label for your default agent. Reply directly to an agent’s answer to continue the conversation. Anyone in the channel can follow up this way, even if they don’t have a connection of their own.

## Connect an agent

[Install the Discord bot](./discord/README.md#install-and-run) on a host that stays online. Configure [HTTPS callbacks](./discord/README.md#hosting) so agents can reply in Discord. Then use `/connect` with the type below. Add `label:work` or another short name if you want to switch agents.

| Agent | Connection type | What you need |
| --- | --- | --- |
| [OpenClaw](./discord/README.md#openclaw) | `openclaw` | Gateway URL, hook token and optionally an agent ID |
| [Grok Bot via webhook](./discord/README.md#grokbot-webhook) | `grokbot-webhook` | Routine webhook URL and sender key |
| [Grok Bot via email](./discord/README.md#grokbot) | `grokbot` | Routine email address and [Resend](./discord/README.md#resend) configured on the bridge |
| [Hermes](./discord/README.md#hermes) | `hermes` | Webhook route URL and signing secret |
| [ChatGPT Dot](#pair-discord-with-dot) | `dot` | A shared [relay](./relay/README.md) and a [private Site](./dot-template/README.md) per user |
| [Custom webhook](./discord/README.md#webhook) | `webhook` | HTTPS endpoint and signing secret |

Only Dot needs the relay and Site. To send replies through a second bot in one channel, run the [optional gateway](./gateway/) or [reuse a compatible local gateway](./discord/README.md#optional-durable-transport). The primary bot still handles incoming mentions.

## WhatsApp

WhatsApp currently connects to **ChatGPT Dot only**. Follow the [relay and watcher setup](./relay/README.md) to link `wacli` and choose wake words, then connect a [private Site](./dot-template/README.md). You don’t need a Discord bot. Replies come from the linked WhatsApp account.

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
