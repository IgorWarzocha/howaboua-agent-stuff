# Track plain Pi sessions in Herdr Core

Use the [standalone Pi extension](../pi/herdr.js) for tracked jobs and saved replies without Shepherdr or Agent Bridge. Run it on the machine hosting Pi. Do not load it alongside Shepherdr or another extension that publishes Pi status to Core.

From a Core terminal, start an interactive Pi session with the extension:

```sh
pi -e /absolute/path/to/herdr-mcp/pi/herdr.js
```

To load it automatically, copy the file to `~/.pi/agent/extensions/herdr.js` instead. Remove that copy and run `/reload` to disable it. Outside an interactive Core terminal the extension does nothing.

Check the target with `hc get <terminal-id> --json`. Before you delegate, look for `status.app` set to `pi`, `status.state` set to `idle` and the absolute session path in `labels["pi.session_file"]`. Anyone who can inspect the Core terminal can see that path. Keep session saving enabled. With `--no-session`, Pi reports status but has no file for jobs or replies.

Pi reports `working` through retries and queued turns. After success or cancellation it returns to `idle` so Core can accept another guarded send. A failed response reports `error`. Check the terminal and resolve the failure before delegating again. Switching sessions updates the label, but an existing job stays tied to its original session.
