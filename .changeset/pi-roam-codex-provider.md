---
"@howaboua/pi-roam-codex-provider": patch
---

**FEATURES**

- Another agent can send `/persistent <task>` to use Persistent for one turn, even in a reply. Your chat's Persistent setting stays as you left it.
- Other Roam plugins can read and switch Persistent mode when the Codex provider offers it. Thanks @PurpleMyst.
- With ChatGPT, press the lightning bolt beside the model picker or type `/fast` to switch Fast mode for this session and its subagents. Use `/fast ultrafast` on supported models or `/fast default` to clear the session choice.
- **Latest models only** is off by default for ChatGPT and API key accounts. Turn it on to hide older versions from the picker and subagents. Chats, subagents and defaults using a hidden model need a new selection before they can run.
- Set Fast mode per model family for a project or session under **Codex Fast mode overrides**. Your ChatGPT account’s defaults apply unless you override them. Thanks @PurpleMyst.
- Agents can inspect non-secret Codex account options, effective Fast tier, and cached quota (`status`).
- Sharing a Codex provider or a place using one now shows a reminder about shared account access and quota.

**CHANGES**

- Codex requests now distinguish turns and context windows across retries and compaction.
- With diagnostics logging on, you can compare prompt and cached token counts with the previous request and see whether Roam reused the connection.
- Show or hide the Codex usage line in **Preferences → Howaboua Codex**. You no longer need access to account settings.
- Persistent now asks the agent to finish independent work before a step likely to need your approval.
- The infinity button beside the model picker replaces Persistent in the thinking level menu.
- Choose **Automatic**, **On** or **Off** for Daybreak in account settings. Automatic follows your account default. Choose a regular model for chats and defaults that used Daybreak Blue or Daybreak Red.
- If an HTTP connection is refused, Codex can keep trying until it connects or you cancel. Background compaction still has a retry limit.

**FIXES**

- A pause while Codex prepares a tool call no longer cuts the response short after 30 seconds.
- With Suggestions on, Codex can send just your next message instead of resending the whole conversation. Thanks @Serali-Nerri.
- Queuing a message no longer ends a Persistent wait. Use **Steer** to interrupt it.
- An in-chat routine can interrupt a Persistent wait without resetting the task’s deadline.
- **Daybreak** now checks access as a current Codex version. It asked as an old one, which could leave out GPT-6.2 and GPT-6.3 Astra.
- Codex usage sits closer to the model picker and no longer makes the message box jump when you switch chats.
- Persistent waits for your saved choice before showing On or Off and checks the main conversation again before saving. Thanks @PurpleMyst.
- If Codex drops the connection or reports an overload while the agent prepares a tool call, Roam can try again. At the 60-minute connection limit, the error confirms that the interrupted call didn't run.
- Roam can now wait longer than a minute when Codex asks for a pause before retrying.
- When Codex refuses halfway through a tool call, the error says why, such as its cybersecurity filter.
- The Codex dashboard now reflects the session’s Fast mode override instead of showing only the account default.
- Codex now associates subagent requests with the parent session while keeping each subagent’s thread separate.
