# Restart one Agent Bridge worker

Run the command from the Agent Bridge directory as the user running the supervisor:

```sh
npm run restart:worker -- herdr-events
```

Use the worker name printed by `node service.ts check`: `discord`, `relay`, `whatsapp`, `github`, `herdr-events`, `herdr` or `roam`. For a custom configuration, use the same path you passed to `start`:

```sh
node service.ts restart github --config /path/to/.env
```

The supervisor rereads the configuration and checks the selected worker before stopping it. It waits for the old process to exit before starting the replacement. Other workers keep running. Restarting `relay` briefly interrupts both Discord and WhatsApp delivery if they share it.

The command checks the replacement's listeners. Discord without a local listener reports a skipped probe. Check the log for "Discord bridge ready." If a connection check fails, inspect `journalctl --user -u agent-bridge`. The supervisor keeps the new settings and retries crashed workers. Restore the previous settings and restart the worker again to roll back.

Use `npm run restart` for the whole user service after changing which workers run, changing settings shared by multiple workers or updating the supervisor itself. A supervisor started before worker restarts were available needs this full restart once.
