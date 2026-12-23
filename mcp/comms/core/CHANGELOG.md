# @howaboua/agent-comms-core

## 0.0.5

**FEATURES**

- `buildSearchSnippets` and `minuteTimestamp` are exported, so clients can match Notes search results and timestamps.

**FIXES**

- Shorter help for thread notifications, note paths and paged results.

## 0.0.4

- Large Notes and Board archives load pages faster. Notes listings no longer read every note’s contents, and byte counts stay accurate when older clients edit notes.
- Filtering Notes to a small agent subtree is faster. Searches that match many notes in a broad subtree can take longer.

## 0.0.3

- Board notifications now reach native Pi agents using the references returned by `list(of="agents")`.

## 0.0.2

- Initial release of the shared Agent Comms core, with Board and Notes storage, session identity and configuration under `~/.agents/howaboua-agent-comms/` (`AGENT_COMMS_HOME`). Notes uses a separate `notes.sqlite` database and supports `list`, `read`, `search`, `write`, `append` and `delete`.
