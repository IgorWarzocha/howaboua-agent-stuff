# Control a running Herdr App window

Use `app` to inspect the window or change what someone sees. For work that should stay hidden, use Core `spawn`. The bridge never starts or raises the App to inspect it. Core works without it.

The service runs `herdr-app` from its PATH unless you set `HERDR_MCP_APP_BINARY`. To select another App home, set `HERDR_MCP_APP_SOCKET` to the absolute path of its `herdr-app.sock`. The CLI takes the parent directory as `HERDR_APP_HOME`. The running window must use the same Core session and machine catalogue as the bridge. The CLI cannot change or verify that binding.

## Place an agent

Send these as the `command` field of the `herdr` tool, one at a time. With `args`, pass the JSON object as one string without the outer single quotes.

```text
app status
app list
--machine build app space.new '{"name":"Review","tab":"Tests","folder":"/srv/repo","argv":["pi"]}'
--machine build app tab.new '{"space":"Review","name":"Docs","argv":["pi"],"task":"Check the examples"}'
```

`app status` returns the native window snapshot, including focus, layout, overlays and errors. Use **app list** for targets. It lists spaces, tabs and terminal panes. Remote IDs use the permanent machine ID instead of the window's current machine name. Use `pane` for App pane commands and `pane_id` (a `core:` address) for terminal commands, `get`, `read`, `send` and `wait`. The native `terminal` field is for display. Sub-agent addresses are already qualified.

A new space defaults to local. A new tab belongs to its specified space, even on another machine. Use a space ID or an exact, unique space name. A leading `--machine` scopes the list and checks placement. A conflicting selector, ambiguous name or stale ID stops the command. Use the returned space and tab IDs rather than assuming which tab is active.

Both launches require names and default to `focus:false`. Supply an absolute `folder` on the destination to avoid inheriting a directory. The App appends `task` as one final program argument. Launch confirms terminal creation, not agent readiness or task delivery. Check `get` or `read` before sending input. If a launch times out, inspect `app list` before retrying.

## Change the view

Use `app ACTION` followed by a single JSON object. The bridge accepts only the actions below and the two launches above. Change focus or layout only when requested.

| Action | Fields |
| --- | --- |
| `space.select`, `tab.select`, `tab.settle`, `tab.unsettle` | `id` |
| `space.rename`, `tab.rename` | `id`, `name` |
| `space.move`, `tab.move` | `id`, one-based `index` |
| `pane.focus`, `pane.zoom` | `pane` |
| `pane.rename` | `pane`, `name` |
| `pane.resize` | `pane`, `direction` (left, right, up or down), positive `px` |
| `pane.swap` | `pane`, `target` in the same tab |
| `pane.split` | `pane`, `direction` (right or down), `focus:true`, optional `argv` |
| `agent.focus`, `terminal.peek`, `terminal.park` | `terminal` |
| `terminal.pin` | `terminal`, boolean `pinned` |
| `layout.switch` | existing layout `name` |
| `layout.show`, `layout.hide`, `layout.toggle` | layout node `id` |
| `layout.resize` | layout node `id`, positive `px` |
| `layout.select` | `stack`, `child` |

Splits take focus. Use a background tab instead if the existing view must stay in place. Settling hides a tab without ending it. Parking removes a terminal's pane and disables Core keep without killing it. App pinning is asynchronous; verify with `get`. Layout actions and status apply to the whole window, not one machine. The bridge does not replace layout files, close whole workspaces, or forward arbitrary App commands.
