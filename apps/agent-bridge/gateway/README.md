# Optional Discord gateway

Use a second bot identity for reads, replies, posts and reactions in **one server text channel**. The [Discord bridge](../discord/) still receives mentions, owns routing and checks user permissions. Skip this service if you only need one bot. It doesn’t queue requests or wake sleeping agents.

1. Create a separate Discord bot, enable Message Content Intent and invite it with View Channel, Read Message History, Send Messages and Add Reactions in the selected channel. Restrict its access to that channel.
2. On the same host as the bridge, install Node.js 24 or later. From this directory run `npm ci --omit=dev`.
3. Set `GATEWAY_BOT_TOKEN` **only** in the gateway service’s private environment. Use the second bot’s token, not the bridge bot’s token.
4. Set the same three variables in both services:
   - `DURABLE_BRIDGE_CHANNEL_ID`: the channel ID, not its name.
   - `DURABLE_BRIDGE_PORT`: an unused local TCP port.
   - `DURABLE_BRIDGE_TOKEN`: a shared secret. Generate one with `openssl rand -hex 32`.
5. Run `npm start` under your service manager and restart the bridge with its new settings. Verify a routed reply in the selected channel comes from the second bot.

The connector listens on IPv4 loopback only. Never proxy it to the internet. The bridge can fall back to its own connection when the gateway is offline before dispatch. If a write’s outcome is unknown, check the channel before retrying.
