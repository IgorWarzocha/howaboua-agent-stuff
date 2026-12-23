# @howaboua/pi-codex-wire

## 0.2.1

**FEATURES**

- `projectNotesContext` gives an extension the current Notes window before it prepares a model request.

## 0.2.0

- Added `@howaboua/pi-codex-wire/developer-context` for extensions that register context briefings or coordinate developer messages without importing Pi Codex Conversion.
- Reduced per-turn CPU overhead when scanning large tool outputs and images for developer message carriers.
- Faster local audio reads with lower peak memory usage when loading large audio files.

## 0.1.1

- Fixed duplicate developer messages that could block a session after an interrupted turn. Pi now warns when delivery is unconfirmed.

## 0.1.0

- Added `@howaboua/pi-codex-wire/audio` for extensions that send audio alongside text and images in Pi tool results.

## 0.0.2

- Allow multiple active provider extensions to deliver developer messages in the same session.

## 0.0.1

- Initial release of shared Codex extension protocols for Pi: developer-message delivery and carriers, chronological developer-history rehydration, compaction coordination, and typed `@howaboua/pi-codex-wire/agent-relationship` discovery for subagent extensions.
