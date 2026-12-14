---
"@howaboua/pi-codex-provider": patch
---

- GPT-6.3 Astra now receives recordings from Pi Live Voice directly in your message, alongside any typed instructions.
- When a prompt starts without an open Codex WebSocket, Pi now connects while preparing the prompt. This sends no extra model request.
- Fixed Codex V2 compaction repeating earlier messages when an extension edits a new prompt or inserts temporary context between messages, including after you resume a session.
- Fixed Pi compaction failures on Responses Lite models such as GPT-6.2 Sol when summary requests omitted the required reasoning context.
- Codex V2 compaction now works with Pi’s standard Responses stream on compatible endpoints and keeps the system prompt on both standard and Lite routes.
- Custom Responses Lite routes now apply model, thinking-level and request settings in Pi’s usual order, including routing and privacy preferences. They also respect Pi’s cache settings for session headers.
- Codex V2 and Both now offer an 8k token budget for **Kept user messages**. The default remains 64k.
- Reasoning-drop notices take less space in saved sessions and still report the exact count and distinct reasons.
- Codex V2 can now reuse the previous request during compaction when it can verify which messages an extension added temporarily.
