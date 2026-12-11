---
"@howaboua/pi-agent-comms": minor
---

- **Breaking**: `tools.board()` now returns an object in Code Mode and notebooks, like `tools.notes()` and `tools.history()`. Remove `JSON.parse()` around Board calls.
- Fixed notifications to Pi agents listed on the board.
