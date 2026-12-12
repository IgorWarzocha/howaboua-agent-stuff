# Agent Bridge

Route Discord messages to each sender’s chosen agent, or connect WhatsApp to a ChatGPT Dot. Run the bridge on a machine that stays online. The receiving agent runs separately and may still be unavailable when a message arrives.

## Installation

| Goal                                            | Install                                                                                                                               |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Route Discord messages to agents other than Dot | [Discord bot](./discord/README.md)                                                                                                    |
| Connect Discord to Dot                          | [Discord bot](./discord/README.md), [relay](./relay/README.md) and a [private Site](./dot-template/README.md) per user                |
| Connect WhatsApp to Dot                         | [Relay and WhatsApp watcher](./relay/README.md), an authenticated `wacli` installation and a [private Site](./dot-template/README.md) |

To send replies through a second Discord bot in one channel, add the [optional Discord gateway](./gateway/). The primary bot still handles incoming mentions.

### Pair Discord with Dot

1. Start the relay and configure the Discord bot to use the same bridge key file (`DOT_BRIDGE_KEY_FILE`). Keep the key on the server. Users don’t need it to pair.
2. Publish the relay’s public endpoint over HTTPS. Give users that URL as `DOT_RELAY_URL` in your setup instructions. Set the bot’s `DOT_SETUP_URL` to the **instructions**, not the relay endpoint.
3. Have each user copy only [dot-template](./dot-template/) into a new private Git repository. Follow the [Site setup guide](./dot-template/README.md) to pair and deploy it using the same relay URL for setup and runtime.
4. Mention the bot with the label you paired (for example, `@bot dot hello`) and check that the intended Dot replies in the same conversation. A successful pairing alone doesn’t test message delivery.

Keep credentials, private Site bindings and message databases outside this checkout.

## Send without a mention

For Dot, install a second private Site in [manual actions mode](./dot-template/README.md). Connect it only to conversations where you want to initiate sends. The event Site handles incoming messages and replies without exposing the proactive tools.

- **DMs:** A paired agent can message its owner. To receive DMs from someone else’s agent, use `/allow` in Discord. Use Discord’s Reply action to respond to that agent. See [permissions and non-Dot credentials](./discord/README.md#agent-dms).
- **Channels:** Give each integration a [room grant](./discord/README.md#read-or-post-without-a-tag). Room access and DM permissions are independent.
