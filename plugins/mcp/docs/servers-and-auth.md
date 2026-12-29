# MCP Servers and Authentication

## Inspecting Servers

- `howaboua__mcp__server__config({ server })`: Read status (`connecting`, `connected`, `signIn`, `failed`), last problem, `alias`, `transport`, `signedIn`, non-secret credential metadata (`valueNames`, `valuesFile`), `tools`, and `skills`. Plaintext secret values never leave the server.
- Once connected, a server's tools appear under `mcp__<alias>__*` (or its name when `alias` is empty).

## Requesting Sign-In and Credentials

Never put API keys, bearer tokens, or secrets into `transport` arguments or URLs:

- **OAuth / interactive sign-in**: When `config` reports `status: "signIn"`, call `howaboua__mcp__server__ask_sign_in({ server, why })`. A person completes sign-in in the Inbox and a notice returns when done.
- **API keys, headers, and environment variables**: When a server needs headers (HTTP) or environment variables (stdio) and `valuesFile` is `""`, call `howaboua__mcp__server__ask_credentials({ server, names, why })`. The person saves values directly into `pi.secrets` Vault; plaintext never enters agent context.
- Servers with `valuesFile !== ""` load their headers/variables from a config file and cannot accept Inbox credential requests.
