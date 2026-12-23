# @howaboua/pi-suggestions

## 0.0.7

**BREAKING**

- Suggestions are now on if you never set them, and count towards your model usage. Turn them off in `/suggestions`.

**FEATURES**

- Suggestions use the current chat model until you choose another. It sees the whole chat and rereads it from the provider’s prompt cache. On Codex this needs Pi Codex Provider.

**FIXES**

- Codex drafts run in their own thread, so they don’t disturb the chat.

## 0.0.6

- Pi loads precompiled JavaScript instead of transpiling TypeScript at startup.

## 0.0.5

- Count next-prompt suggestion model usage in Pi's session totals, including fallback calls and unused drafts.

## 0.0.4

- Disabled suggestions no longer scan conversation history. Enabled suggestions scan it once per request.
- Suggestion requests no longer repeat the draft instruction on every turn.

## 0.0.3

- Requires Pi 1.5 or newer.
  - Removed custom changelog suppression. Updates use Pi's native notices and `collapseChangelog`.
  - Fixed ghost suggestions in empty editors with decorated prompt prefixes, including `pi-powerline-footer`.
  - Added an off-by-default chat model fallback for unavailable or failed suggestion models.

## 0.0.2

- Added editable Markdown instructions in /suggestions, with defaults favouring productive next actions and avoiding repeated requests or completed work.

## 0.0.1

- Add opt-in next-step suggestions for human terminal sessions, with editable inline drafts and /suggestions model, reasoning and on/off settings. Private prediction history reuses provider caching within each chat context window.
