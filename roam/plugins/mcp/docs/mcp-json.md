# mcp.json File Servers

## Switches and Inspection

- `howaboua__mcp__files__config({ files })`: Read active switches (`machineFile` for `~/.config/pi/mcp.json`, `projectFile` for `.pi/mcp.json`).
- `howaboua__mcp__files__status({})`: Inspect discovered `mcp.json` files across active conversation locations, parse problems, and non-secret live status, `shadowed` state, and tool names for every discovered server.
- `howaboua__mcp__files__configure({ files, switches })` / `howaboua__mcp__files__make({ workspace, switches })`: Change switches (Admin).

## Signing In to HTTP `mcp.json` Servers

- When `howaboua__mcp__files__status` shows an HTTP server with `status: "signIn"` and `shadowed: false`, call `howaboua__mcp__files__ask_sign_in({ link, why })` (or pass unique `name`).
- A person completes sign-in from the Inbox; the request settles once the server connects.
- If a server is `shadowed: true`, the Settings-configured `McpServerKind` takes precedence — inspect and sign in through `howaboua__mcp__server__*` instead.
