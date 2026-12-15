# Connect Agent Bridge to ChatGPT

Run the [private MCP server](./mcp/) beside your gateways. OpenAI's [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) connects over outbound HTTPS. No public MCP endpoint is required. GitHub webhooks and remote users pairing with a shared relay still need their own reachable routes.

## Check the boundary first

Use one tunnel per owner. In [Platform Tunnels](https://platform.openai.com/settings/organization/tunnels), create **Agent Bridge** and select only your own Platform organization and ChatGPT workspace. Check who can use the tunnel in both. Anyone who can invoke this server gets the same grants. Do not use this setup in a shared workspace or organization with other tunnel users. A private plugin name is not an access control.

Have the owner create a **restricted** [runtime key](https://platform.openai.com/settings/organization/api-keys) with only **Tunnels → Read and Use**. Set an expiry and plan rotation. Never use an admin key. The owner should enter secrets directly into a password manager or private files outside the checkout, not into chat, shell arguments, screenshots or transcripts. An agent can check names, file modes and readiness without printing values.

## Run the client

1. Download the current [official client](https://github.com/openai/tunnel-client/releases/latest) for your host and verify its release digest. Install it on your PATH. Use Node 26.12.1 or newer.
2. Create a private directory (mode 700) with two files (mode 600). Put only CONTROL_PLANE_API_KEY in control.env. Put the [MCP grants](./mcp/README.md#grants) in grants.env, starting with just the access you need. Use loopback addresses for local gateways. Neither file is the supervisor's environment.
3. Create an executable launcher in that directory (mode 700). Use absolute paths. This Linux example clears the parent environment so the MCP child never inherits the Platform key.

~~~sh
#!/bin/sh
exec /usr/bin/env -i HOME="$HOME" PATH=/usr/bin:/bin /absolute/path/to/node \
  --env-file=/absolute/private/grants.env /absolute/checkout/mcp/index.ts
~~~

4. Initialize a profile once, then check and run it. Supply control.env through your service manager's EnvironmentFile or a private shell with tracing off. Never paste the actual key into the command.

~~~sh
tunnel-client init --profile agent-bridge --sample sample_mcp_stdio_local \
  --tunnel-id tunnel_REPLACE_ME --mcp-command /absolute/private/launch \
  --health-listen-addr 127.0.0.1:18919
tunnel-client doctor --profile agent-bridge
tunnel-client run --profile agent-bridge
~~~

Keep the client running separately from the gateways. Check http://127.0.0.1:18919/readyz locally. Restart the tunnel client after changing grants, then refresh the plugin's tools. To restart a single gateway instead, see [worker restarts](./RESTART.md).

For the optional [systemd user service](./agent-bridge-tunnel.service), use `~/.local/share/agent-bridge/tunnel` as the private directory. Place the client executable there and pass `--profile-dir "$HOME/.local/share/agent-bridge/tunnel"` to each client command above. Stop the foreground client, copy the unit to `~/.config/systemd/user/`, run `systemctl --user daemon-reload` and then `systemctl --user enable --now agent-bridge-tunnel`.

## Verify in ChatGPT

Open [Plugins](https://chatgpt.com/plugins) → Add → Add custom MCP server. Name it **Agent Bridge**, select **Tunnel** and your tunnel ID. Choose **No authentication** only after checking the single-owner boundary above. Review the warning, create the plugin and connect. Keep tool approvals on. Check the discovered tools against your grants before allowing writes.

Ask in the intended chat to subscribe through **Agent Bridge** to a specific [event](./mcp/README.md#notifications). Discovery alone does not subscribe. Verify a real notification in that chat before retiring any previous delivery route. Avoid duplicate subscriptions. To disconnect, unsubscribe in that chat first, then disconnect the plugin, stop the client and revoke its runtime key.

If the tunnel is offline, a request may wait or time out before reaching the server. Tell the user. Check job status and the original request ID before considering another attempt. Never automatically repeat an uncertain write. Jobs already accepted by the local gateway remain there.
