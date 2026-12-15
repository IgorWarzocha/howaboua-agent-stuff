# Agent Bridge relay

The relay connects WhatsApp to your agents and sends signed [MCP Events](https://developers.openai.com/plugins/build/mcp-events) to ChatGPT Dot. WhatsApp works without Discord. Dot connects through the [private stdio MCP server](../mcp/) over the OpenAI tunnel. Keep [shared](../shared/) beside this directory, including its package manifest.

For optional [Herdr notifications](../herdr/), run `herdr.ts` separately. It needs no chat configuration.

## Install

Use Node.js 24 or newer on Linux. Run these commands from `apps/agent-bridge/relay`. Create a private state directory outside the checkout. The relay stores subscription secrets, pending events, message text and reply destinations alongside `DOT_RELAY_DB`. Keep this directory private and persistent.

```sh
npm ci --ignore-scripts
npm run check
umask 077
state="$HOME/.local/state/agent-bridge"
mkdir -p "$state"
export DOT_RELAY_DB="$state/relay.sqlite"
```

Configure Discord, WhatsApp or both below. Start the relay with `node service.ts`. For unattended use, run the same command under a supervisor with this working directory and a private environment file. Restart after changing the configuration.

Upgrading from Python? Stop both old processes first. Keep the same absolute database and state paths, credentials and ports. The Node processes read the existing SQLite databases and watcher JSON files in place. Do not run both versions at once.

On the same host, set `DOT_RELAY_URL=http://127.0.0.1:8795` for the MCP server and claim helper. For remote clients, expose only the public listener through an HTTPS reverse proxy. Forward POST bodies and Authorization intact and send Content-Length. For example, route `https://relay.example.org/dot-relay/` to `http://127.0.0.1:8795/`. Strip the proxy prefix, or use the supported `/dot-relay` prefix. Give remote clients the base URL without a trailing slash as `DOT_RELAY_URL`. Do not log bearer headers, message bodies or pairing codes.

| Port setting          | Default | Purpose                                                  |
| --------------------- | ------- | -------------------------------------------------------- |
| `DOT_PUBLIC_PORT`     | 8795    | MCP requests, claims and optional signed Discord webhook |
| `DOT_RELAY_PORT`      | 8796    | Local bridge and watcher only. Never proxy.              |
| `DOT_ACTIVATION_PORT` | 8797    | Discord bot’s activation listener. Never proxy.          |

The default callback host is `connectors.api.openai.com`. The relay verifies webhook challenges, checks public IPs and rejects redirects. Change `DOT_CALLBACK_HOST` only for a verified provider change. Use an exact hostname, not a URL or wildcard.

## Discord pairing

1. Install the [Discord bot](../discord/README.md). Set the same `CALLBACK_BASE_URL` on the bot and relay. It must be an HTTPS URL on port 443, without credentials, a query or a fragment. The relay accepts reply URLs only under its exact host and path. The reverse proxy must route that base to the bot, not the relay.
2. Set `DOT_DISCORD_CHANNEL` on the relay to the allowed numeric Discord channel ID. Child threads have different IDs.
3. Create a shared key **once**. Set `DOT_BRIDGE_KEY_FILE` on both processes and match the two internal ports. The services must be able to read the same file.

```sh
export DOT_BRIDGE_KEY_FILE="$state/bridge-key"
test -e "$DOT_BRIDGE_KEY_FILE" || (umask 077; openssl rand -hex 32 > "$DOT_BRIDGE_KEY_FILE")
```

4. Set the bot’s `DOT_SETUP_URL` to a public HTTPS guide containing the [private MCP setup](../mcp/) location, your relay URL and the channel. Never give a user the bridge key. Restart the bot and relay.
5. Pair with `/connect type:dot label:dot`. The local claim helper claims a one-use code within ten minutes. The relay asks the bot to activate the reserved slot before committing the pairing token hash. If the result is unclear, check `/status` before trying again. A new pairing does not overwrite an existing link.

An existing single-owner signed webhook can instead use `DOT_DISCORD_OWNER`, `DOT_WEBHOOK_SECRET` and `DOT_RELAY_TOKEN` together. Keep them unset for normal pairing. The endpoint is `/discord` below the relay base, accepts the default or `dot` label and checks every request author against that owner. A paired link also supports direct follow-ups from other participants, identified separately in the read result.

Paired Discord tokens also authorise POST `/discord/wake_words`, POST `/recipients` with an empty object and POST `/dm` with `recipient_id`, `text` and `request_id`. The relay supplies the pairing ID to the bot over the activation listener. The bot checks the active link and relevant chat or recipient grant. Never expose the activation listener through the HTTPS proxy. ChatGPT tool permissions do not change bearer privileges.

Paired channel reads put supplied history in a separate `conversation` JSON line after the active requests. A paired DM follow-up uses the same event and scoped reply callback as a channel mention. The relay accepts a single human request marked `DM` with a Discord `@me` message link. It forwards neither DM history nor the DM link to the MCP server.

## Optional WhatsApp watcher

Install [wacli](https://wacli.sh) on the relay host. Authenticate a dedicated store and check `wacli --read-only doctor` with `WACLI_STORE_DIR` set. Use a release with signed sync webhooks, the local send socket and `send text --reply-to` and `--allow-self`. Do not start a second sync on the same store.

Generate a different secret for each credential with `openssl rand -hex 32`. Store secrets outside the checkout.

| Setting                         | Used by                                                                                                                                                          |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DOT_WHATSAPP_KEY`              | Watcher and relay. Authenticates local wake handoffs.                                                                                                            |
| `DOT_WA_WEBHOOK_SECRET`         | Watcher and wacli sync. Verifies incoming messages.                                                                                                              |
| `WACLI_STORE_DIR`               | Sync, watcher and relay. Absolute path to the linked store.                                                                                                      |
| `DOT_WA_STATE_DIR`              | Watcher and relay. Same private directory for `wakes.sqlite` and sent receipts.                                                                                  |
| `DOT_WA_CHATS`                  | Watcher and relay. Identical JSON chat permissions, as below.                                                                                                    |
| `DOT_WHATSAPP_TOKEN`            | Dot only. Relay and private MCP server. Grants WhatsApp reads and replies.                                                                                       |
| `DOT_WHATSAPP_MANAGEMENT_TOKEN` | Dot only. Relay and private MCP server. Grants phrase management, never reads or replies.                                                                        |
| `DOT_WA_CONTEXT`                | Watcher. Set to `1` to include up to six earlier same-chat messages for all enabled agents. Default: trigger only.                                               |
| `DOT_WA_QUOTED_REPLIES`         | Watcher. Set to `1` to let a direct reply to a confirmed send wake the same agent for 30 minutes. Requires receipt `id` and webhook `ReplyToID`. Off by default. |

### Choose chats and agents

Set `DOT_WA_CHATS` to a JSON object. Replace the example destinations with exact chat IDs from your store. Use short, stable aliases beginning with a lowercase letter. Never reuse a chat or agent alias for another destination. Only the listed agents can wake in each chat.

```json
{
  "project": {"jid":"123456789012345@g.us","agents":["research","dot"]},
  "home": {"jid":"12345678901@s.whatsapp.net","agents":["dot"]}
}
```

For agents other than Dot, set `DOT_WA_CALLBACK_BASE_URL` on the relay to its public HTTPS base, such as `https://relay.example.org/dot-relay`. Disable request path logging for `/whatsapp/reply/` because the URL itself grants one reply. Set `DOT_WA_AGENTS_FILE` on the relay to a private JSON file like this:

```json
{
  "research": {
    "type": "hermes",
    "options": {"url":"https://agent.example.org/webhooks/whatsapp","secret":"REPLACE_WITH_ROUTE_SECRET"},
    "managementToken": "REPLACE_WITH_A_NEW_RANDOM_SECRET"
  }
}
```

| Type                  | Options                                                                               |
| --------------------- | ------------------------------------------------------------------------------------- |
| `hermes` or `webhook` | HTTPS `url` and signing `secret`                                                      |
| `openclaw`            | Gateway `url`, hook `token`, optional `agent_id`                                      |
| `grokbot-webhook`     | Cursor routine `url` and sender `token`                                               |
| `grokbot`             | Mailbox `email`, optional `tag`. Set `RESEND_API_KEY` and `RESEND_FROM` on the relay. |

Restart both processes after changing permissions. Existing Dot installations without `DOT_WA_CHATS` retain the watcher’s comma-separated `DOT_WA_WAKE_WORDS` across supported chats, without managed phrases. With explicit chats those static phrases apply only to Dot’s listed chats. They remain separate from managed phrases. An optional exact `DOT_WA_BOT_JID` on both processes only accepts Dot’s separate `DOT_WA_BOT_PHRASE` on the watcher.

### Manage wake phrases

Keep each `managementToken` private to its agent. For Dot, configure the [private MCP server](../mcp/) and review the `wake_words` permission in ChatGPT. Other agents POST JSON to `/whatsapp/wake_words` with `Authorization: Bearer <managementToken>`. For example:

```json
{"action":"add","chat":"project","phrases":["hey hermes","fact check"]}
```

Use `{"action":"list"}` to discover authorised aliases. Omit `chat` for global phrases within the agent’s permitted chats. Use `test` with `text` to check a phrase without waking anyone. Use `remove` with `phrases` to delete phrases, including from a retired alias. See [limits and local reset](../shared/README.md#wake-phrases). The watcher ignores messages that match more than one agent.

### Start the watcher

Run `node watcher.ts` under the same OS account as the relay. Keep the watcher on loopback. Attach the webhook to your existing sync command or start one sync:

```sh
wacli sync --follow --webhook http://127.0.0.1:47991/ --webhook-allow-private \
  --webhook-secret "$DOT_WA_WEBHOOK_SECRET"
```

If changing `DOT_WA_PORT` or `DOT_RELAY_PORT`, update both ends. Keep the host private because the CLI accepts the webhook secret as a process argument. Tell participants which agents can read messages and leave context off unless everyone agrees.

Agents receive redacted text, not chat destinations. Non-Dot agents POST `{"text":"..."}` to the supplied `callback.reply_url`. Dot replies through the private MCP server. Replies quote the trigger and begin with the agent’s name in brackets. Each wake permits one attempt within 30 minutes. Dot also requires its latest awakened chat. All agents share six send attempts per hour, at least 30 seconds apart. Each non-Dot agent can have up to 12 wakes in a 30-minute window. Outgoing text hashes and confirmed receipt IDs suppress echoes.

## Verify and troubleshoot

For Dot, **Subscribed** means the relay has a subscription, not that Dot responded. Test Discord with `@bot dot hello` and WhatsApp from a phone. Confirm the reply appears in the original chat. A local CLI send may not produce a sync webhook.

The watcher saves matched wakes before acknowledging them. It retries pending handoffs after a restart or temporary failure until five minutes after the original message. Dot retries use the same event ID. A non-Dot provider request may already have queued work even if no response arrived, so the relay reserves it before dispatch and never sends it twice. An outage, an interrupted dispatch or a missing subscription can still lose a wake. Never retry an uncertain reply. Check the conversation first.

To revoke access, remove the agent from the chat configuration and remove unused credentials, then restart both processes. Keep an explicit allowlist while static Dot phrases are set. To stop all WhatsApp access, stop the watcher and remove WhatsApp settings from the relay. For Discord, stop the Dot monitor and use `/disconnect label:dot`.
