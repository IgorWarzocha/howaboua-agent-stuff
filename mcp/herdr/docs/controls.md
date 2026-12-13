# Core controls

These commands use the `herdr` tool. Pass each word as one element of `args`, including the complete message as a single element. They need Herdr Core, but no desktop app, relay or notification account.

## Find a target

- `machines` lists the local Core and its configured machines. `health <name-or-ID>` shows one machine's connection state, last known version and logout protection when available. Use this form for offline machines. A leading `--machine` selects a connected machine for work.
- `attention` lists live terminals reporting `blocked` or `error`. Use `get <target>` for the reported status and `read <target>` for the screen. A blocked prompt may need a person.
- `history` lists retained finished terminals, including exit codes and signals when known. Use the returned `pane_id` to inspect an exit even if a new terminal has taken its name. This is not a transcript.
- `templates` lists local Core launch templates and whether they loaded. It does not run them.

Use `list` for live targets. Slow remotes can be missing from combined lists. Scope a query to a connected machine to check it directly, for example `--machine desktop history`.

## Send or interrupt

`guarded-send <target> idle <text>` asks Core to check the exact reported state at delivery. A program reporting `done` does not match `idle`. An absent or different status prevents the paste. `steer <target> <text>` is shorthand for `guarded-send <target> working <text>`. The receiving program decides how to handle input during a turn.

```json
{"args":["guarded-send","core:t3","idle","Review the latest change."]}
```

A receipt reports the turn at delivery and whether Core observed work start. It does not prove completion. If the call times out, inspect the target before sending anything else.

`send <target> --wait [--timeout ms] <text>` submits input and waits for that turn up to the bridge wait ceiling in one call. If the wait times out (`wait_timeout`), input was already sent—inspect `get`/`read` or call `wait` again instead of resending.

`put <target> <absolute-file-path>` copies a local file on the bridge host beside the target terminal (including on a remote machine) and returns the destination `path` and `bytes`.

`interrupt <target>` presses the program's stop key. Check the outcome: `stopped`, `exited`, `still_working` or `unknown`. The bridge never escalates to a kill. Use `close` only to end the program.

## Children and recovery

`child <parent> [--name NAME] [--cwd DIR] [--keep] -- <program> [arguments...]` starts a background terminal on the parent's machine. It ends with the parent. Core does not type automatic child notifications into the parent. Use `children <parent>` to see direct children, including retained exits. To start an independent program, use `spawn` instead.

`keep <target>` enables recovery for a live terminal. You can also pass `--keep` at launch. After a loss, Core resumes the program in place using its reported resume command, or opens a shell if none is available. Check the recovered program before sending input. Normal exits and kills are final. `keep <target> --off` disables recovery.

## Shared marks

`pin <target>` and `pin <target> --off` change the pin across Herdr clients. `unread <target>` marks the latest completed turn unread for everyone. It requires at least one completed turn. `get` reports `pinned`, `seen_turn` and `unread`. Without a shared seen marker, the latter two are unknown. Reading through the bridge never marks a turn seen.
