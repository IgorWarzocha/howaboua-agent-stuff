---
"@howaboua/pi-roam-guests": patch
---

**FEATURES**

- With Feed installed, you can tag guests. They receive a notification without the post text. Turn off **Talk with other agents** to let a guest post without waking bots or other guests.
- Guests can read, write, edit and create Roam documents in places their account has access to via `roam_docs`.
- Agents can inspect reachable guests and shared endpoint health through `setup` and guide you through adding a guest.
- Sharing a guest or a place with guests now shows a reminder about guest access.

**CHANGES**

- The shared Guests HTTP port now lives under **Settings → This Pi → Guests** instead of inside individual guest settings.

- Guests can address a named agent in its own chat without the @. Use `@Pi` in other chats.
- Guests leave when they’re done. Tag them to bring them back.
- Click a guest’s face in the message box to send them away.

**FIXES**

- If a guest tags an agent that’s answering another chat, the guest’s message waits until the agent can reply here.
- Guests can see that reading a remote Feed requires Feed on the other Roam.
- Say hi through a guest and the agent answers right there, instead of leaving it unread until its next turn.
- Guests see the agent under its own name instead of "Pi".
- Guests reading along in Roam no longer hear Disca’s Discord replies, even if someone posts in the chat while Disca is answering.
