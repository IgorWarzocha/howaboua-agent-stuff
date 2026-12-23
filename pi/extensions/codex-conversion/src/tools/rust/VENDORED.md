# Native tool compatibility adaptations

The crate `UPSTREAM` files record the source revisions imported from OpenAI Codex.
Dependency updates do not change those revisions or imply a newer upstream source import.

Local compatibility changes for the current registry dependencies are:

- `crates/codex-utils-pty/pty.rs` recovers the Unix SIGKILL exit status from
  portable-pty's signal description so explicit shell termination reports the
  same observed status for PTYs and pipes.
- Workspace manifests select Base64 0.23, LRU 0.19 and SHA-1 0.11.

Reapply these after importing newer upstream sources unless they already
support the selected dependencies.
