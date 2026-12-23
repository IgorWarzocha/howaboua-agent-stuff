# Pi Observatory

See what your agents actually do: which tools they call, with which models, how often it goes wrong and what happened just before. All from the sessions Pi already keeps on your disk.

```sh
pi install npm:@howaboua/pi-observatory
```

You need Node.js 22.18 or newer and the latest Pi. It isn't in the bundles.

## Use

Run `/observatory`. It opens in your browser on the current session. Switch to **All sessions** or search for another one, and filter by model, provider, tool, project and date.

- **Overview** ranks tools and models and graphs errors by day. Select a bar or a day to see the calls behind it, with arguments, results and the conversation around them.
- **Commands** and **Skills** show which ones get used, by you and by agents.
- **Your own tabs**: add a collector and a web page. See [Custom tabs](./docs/custom-tabs.md).
- **PCC cache**: cache hits, retries and transport from Codex logs. See [the tab's guide](./tabs/pcc-cache/README.md).

It updates once when you open it. Select the pause icon for another update, or hold it for two seconds to keep it live.

Something odd in there? Ask your agent:

```text
/observatory agent I've noticed lots of cache misses today. Which sessions, and can we trace why?
```

It investigates first, then talks it over with you.

## Privacy

**Session text can contain secrets.** Observatory uploads nothing and calls no models, but it has no login either. Anyone who can reach the page can read your sessions. It only listens on your own machine. To look from another one, use SSH:

```sh
ssh -N -L 47985:127.0.0.1:47985 user@host
```

## Without Pi

```sh
npx @howaboua/pi-observatory
npx @howaboua/pi-observatory --sessions /path/to/sessions --db /path/to/index.sqlite --port 47985
```

## Settings

Optional settings live in `~/.pi/agent/observatory/config.json`. As with the board viewer, `openCommand: null` makes the command link-only. A custom opener is an argument array, with the viewer URL appended. The server must restart after configuration changes.

```json
{ "openCommand": null, "port": 47985 }
```

For direct access on a trusted network, set `host` to `0.0.0.0` and `publicUrl` to the externally reachable HTTP or HTTPS origin. A reverse proxy must provide HTTPS if desired. Plain HTTP exposes session data to that network. Use SSH forwarding or a protected reverse proxy outside a trusted network. `sessions` and `database` can select other absolute paths. The browser cannot change these paths.

The background server writes `observatory/server.log`. Its PID is in `observatory/server.lock`. Stop that PID with `kill -TERM PID`, then run `/observatory` again to restart it. Do not delete a lock while its process is alive. Changing the database or port does not start a second server in the same agent directory.


## Good to know

- An error is an error even if the agent recovered from it.
- A search that finds nothing often counts as a nonzero exit. That's normal.
- "Never used" means never recorded. Command history starts when you install this.

[What it counts, and how](./docs/evidence.md) has the fine print.
