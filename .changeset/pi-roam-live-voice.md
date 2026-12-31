---
"@howaboua/pi-roam-live-voice": patch
---

**FEATURES**

- Dictate the first message in a new chat. Select the grey microphone to choose a Global provider you manage. With Feed installed, the same choice works for posts, replies and quotes. These drafts wait for you to send them, even if you use **Send on finish** in chats.
- Admins can also enable Feed dictation for editors in Global or in a project. Each place has its own choice.
- Turn on **Send on finish** in **Your settings → Preferences → Live Voice** to send just your transcript or recording and leave your draft untouched. It’s off by default.
- Calls in a chat with more than one resident persona (such as a Bot that also runs Disca) combine both personas instead of dropping one.
- Agents can check shared Live Voice settings and provider readiness (`status`). Your personal dictation preferences stay private.
- Active voice calls now announce waiting Inbox requests from Guardian, Browser, Swarm, Bots, Disca, MCP and Roam itself, not only Ask.
- Voice recordings now work with any audio-capable model provider (including Gemini Interactions), not only Codex Astra.

**CHANGES**

- Choose **Hold to dictate** or **Press to start and stop** in **Your settings → Preferences → Live Voice**. The shortcut starts in hold mode and your choice follows you across browsers.
- When Roam tries to read an expired recording that’s still on disk, the server log records `live-voice.recording.read.expired` without identifying the recording or the person.
