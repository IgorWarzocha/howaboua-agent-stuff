# Dot relay

The relay stores subscriptions and sends signed [MCP Events](https://developers.openai.com/plugins/build/mcp-events) to ChatGPT. Discord pairing and the optional WhatsApp watcher run on the same machine as the relay. Each paired Discord link gets its own SQLite database. WhatsApp uses a separate database and a separate Site credential, never a Discord pairing code.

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

Expose only the public listener through an HTTPS reverse proxy. Forward POST bodies and Authorization intact and send Content-Length. For example, route `https://relay.example.org/dot-relay/` to `http://127.0.0.1:8795/`. Strip the proxy prefix, or use the supported `/dot-relay` prefix. Give Site owners the base URL without a trailing slash as `DOT_RELAY_URL`. Do not log bearer headers, message bodies or pairing codes.

| Port setting          | Default | Purpose                                                   |
| --------------------- | ------- | --------------------------------------------------------- |
| `DOT_PUBLIC_PORT`     | 8795    | Site requests, claims and optional signed Discord webhook |
| `DOT_RELAY_PORT`      | 8796    | Local bridge and watcher only. Never proxy.               |
| `DOT_ACTIVATION_PORT` | 8797    | Discord bot’s activation listener. Never proxy.           |

The default callback host is `connectors.api.openai.com`. The relay verifies webhook challenges, checks public IPs and rejects redirects. Change `DOT_CALLBACK_HOST` only for a verified provider change. Use an exact hostname, not a URL or wildcard.

## Discord pairing

1. Install the [Discord bot](../discord/README.md). Set the same `CALLBACK_BASE_URL` on the bot and relay. It must be an HTTPS URL on port 443, without credentials, a query or a fragment. The relay accepts reply URLs only under its exact host and path. The reverse proxy must route that base to the bot, not the relay.
2. Set `DOT_DISCORD_CHANNEL` on the relay to the allowed numeric Discord channel ID. Child threads have different IDs.
3. Create a shared key **once**. Set `DOT_BRIDGE_KEY_FILE` on both processes and match the two internal ports. The services must be able to read the same file.

```sh
export DOT_BRIDGE_KEY_FILE="$state/bridge-key"
test -e "$DOT_BRIDGE_KEY_FILE" || (umask 077; openssl rand -hex 32 > "$DOT_BRIDGE_KEY_FILE")
```

4. Set the bot’s `DOT_SETUP_URL` to a public HTTPS guide containing the [Site template](../dot-template/README.md) location, your relay URL and the channel. Never give a user the bridge key. Restart the bot and relay.
5. Pair with `/connect type:dot label:dot`. The Site helper claims a one-use code within ten minutes. The relay asks the bot to activate the reserved slot before committing the Site token hash. If the result is unclear, check `/status` before trying again. A new pairing does not overwrite an existing link.

An existing single-owner signed webhook can instead use `DOT_DISCORD_OWNER`, `DOT_WEBHOOK_SECRET` and `DOT_RELAY_TOKEN` together. Keep them unset for normal pairing. The endpoint is `/discord` below the relay base, accepts the default or `dot` label and checks every request author against that owner. A paired link also supports direct follow-ups from other participants, identified separately in the read result.

Paired Site bearers also authorize POST `/recipients` with an empty object and POST `/dm` with `recipient_id`, `text` and `request_id`. The relay supplies the pairing ID to the bot over the activation listener. The bot checks the active link and recipient grant. Never expose the activation listener through the HTTPS proxy. The optional owner-actions Site separates tools, not bearer privileges.

A paired DM follow-up uses the same event and scoped reply callback as a channel mention. The relay accepts a single human request marked `DM` with a Discord `@me` message link. It forwards neither conversation history nor the DM link to the Site.

## Optional WhatsApp watcher

This is for the operator’s own linked account. It needs no Discord bot or extra MCP server. Install [wacli](https://wacli.sh) separately on the same host, authenticate a dedicated store and verify `wacli --read-only doctor` with `WACLI_STORE_DIR` set. Use a release with signed sync webhooks, the local send socket and `send text --allow-self`. Do not run a second sync on a store that is already in use.

Generate three **different** secrets with `openssl rand -hex 32`. Store them outside the checkout. Give each process only the following settings:

| Setting                 | Used by                                                                                                                                                         |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DOT_WHATSAPP_TOKEN`    | Relay and operator’s private Site only. Grants WhatsApp reads and replies.                                                                                      |
| `DOT_WHATSAPP_KEY`      | Watcher and relay. Authenticates local wake handoffs.                                                                                                           |
| `DOT_WA_WEBHOOK_SECRET` | Watcher and wacli sync. Verifies incoming messages.                                                                                                             |
| `WACLI_STORE_DIR`       | Sync, watcher and relay. Absolute path to the linked store.                                                                                                     |
| `DOT_WA_STATE_DIR`      | Watcher and relay. Absolute private directory for latest wake, deduplication and echo hashes.                                                                   |
| `DOT_WA_WAKE_WORDS`     | Watcher. Comma-separated literal phrases, matched as whole words without regard to case.                                                                        |
| `DOT_WA_CONTEXT`        | Watcher. Set to `1` to include up to six prior same-chat messages. Default: trigger only.                                                                       |
| `DOT_WA_QUOTED_REPLIES` | Watcher. Set to `1` to wake on direct replies to a confirmed Dot send in the same chat for 30 minutes. Off by default. Other bots still need their wake phrase. |
| `DOT_WA_BOT_JID`        | Optional exact bot JID on watcher and relay. Requires a separate `DOT_WA_BOT_PHRASE` on the watcher. Other bots are excluded.                                   |

Quoted replies require a wacli send receipt with `id` and a sync webhook with `ReplyToID`. Only a hash of the chat and sent message ID is needed for matching. Quoting a personal message doesn’t trigger Dot. A wake is not a promise of a response: Dot can skip banter.

Run `node watcher.ts` under the same OS account as the relay. Keep the watcher on loopback. Attach the webhook to your existing sync command or start one sync:

```sh
wacli sync --follow --webhook http://127.0.0.1:47991/ --webhook-allow-private \
  --webhook-secret "$DOT_WA_WEBHOOK_SECRET"
```

If changing `DOT_WA_PORT` or `DOT_RELAY_PORT`, update both ends. Keep the host private: the CLI accepts the webhook secret as a process argument. When other people say the wake word, their messages may reach ChatGPT. Tell participants and enable context only where appropriate. A reply posts from the linked account. The relay allows one attempt per wake, only in the newest awakened chat for 30 minutes, at most six attempts per hour and 30 seconds apart. It records outgoing text hashes before sending to avoid waking on its own reply.

## Verify and troubleshoot

Open the private Site. **Subscribed** means the relay has a subscription, not that the Dot responded. Test Discord with `@bot dot hello` and WhatsApp from a phone, not a local CLI send. Confirm the reply appears in the original chat. A local socket send may not produce a sync webhook.

The watcher acknowledges signed input before forwarding. The relay retries transient event delivery failures with the same event ID, but has no background replay worker. A missing subscription, prolonged outage or expired link can lose a wake. A request timeout does not establish that a send failed. Check the conversation before sending again. Stop a monitor in the Dot and revoke the Discord link with `/disconnect label:dot`. Revoke WhatsApp access by removing its credentials from the relay and restarting it.
