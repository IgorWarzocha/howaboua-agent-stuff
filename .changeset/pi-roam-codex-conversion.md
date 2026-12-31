---
"@howaboua/pi-roam-codex-conversion": patch
---

**FEATURES**

- Agents can inspect a Roam Image Thing directly with `view_media`, without exporting it to a file.
- Plugins can import `PccShellChecks` and `PccToolPresentation` from `@howaboua/pi-roam-codex-conversion/contract` instead of recreating the registry tokens. Thanks @PurpleMyst.
- With Agent Comms, successful messages sent from cells can count towards recent contacts when the recipient’s session ID is already visible in the cell or its output.
- Another agent can send `/persistent <task>` to use Persistent for one turn, even in a reply. Your chat's Persistent setting stays as you left it.
- Other Roam plugins can read and switch Persistent mode when PCC offers it. Thanks @PurpleMyst.
- Cells now warn the agent when a tool returned only part of its text.
- Agents can inspect active PCC settings (`status`) and guide you to a prefilled Make request when image fallback or model scope blocks a call.

**CHANGES**

- When you run a notebook script, the agent gets the request at its next step instead of after the current turn.
- Transcript readers can see which file `view_media` opened, even when a cell calculated the path. Thanks @PurpleMyst for reporting this.
- Cell help shows when a fresh context requires a chat title, how to address a subagent with `to`, supply an image and look up Ask without opening an Inbox question.
- Tool summaries show the action names for reading another agent’s answers, generating images and checking an MCP server’s status.
- Agents are prompted to look up unfamiliar actions and arguments instead of guessing, and to check workspace kinds before filtering. Looking up an unknown action lists the available actions.
- Before writing a cell, agents now see that `eval` and `new Function` are unavailable.
- Psychoscript cells support `AbortController` and give clearer errors for unescaped backticks.
- Time reminders read less chat history between tool calls.

- Agents are prompted to check available evidence before asking you to resolve an uncertainty.
- PCC no longer tells agents to split edits into one patch per file.
- Agents can answer the first question without naming the chat first.
- Agents are told to include actual constraints when delegating work and not to invent limits or approvals when relaying a request.
- Agents sending messages to another chat now see that a link alone doesn’t grant access.

- Persistent now asks the agent to finish independent work before a step likely to need your approval.
- The Back arrow on the Plugins page moved out of PCC. Install Roam UI Tweaks to keep it.
- Subagents report back automatically. `spawn` ignores `wait`, `once` and `schema`; `send` ignores `wait`.

- The infinity button beside the model picker replaces Persistent in the thinking level menu.
- PCC messages to another session now steer its agent at the next step, even with `steer: false`.
- A single `store()` result can now use all the space left in the notebook.
- Steering during `exec` or `wait` lets the agent see your message sooner. Running commands keep their session IDs and output. Follow-ups still wait for the turn to end. Thanks @isty2e.
- Agents are asked to check their findings and leave delegated work to the subagent.
- The agent sees what deferred tools and groups do before choosing one. Looking up a tool also shows its instructions and what it returns.
- If Roam lists an MCP server as connecting, a cell calling a tool by its full name waits up to a minute for it to appear.
- Inline audio support is now declared by each model provider instead of being hardcoded to Codex Astra.

**FIXES**

- Queuing a message no longer ends a Persistent wait. Use **Steer** to interrupt it.
- Agents no longer get told to end the turn to receive a subagent’s report.
- An in-chat routine can interrupt a Persistent wait without resetting the task’s deadline.
- The audio warning now describes the current model’s limits without recommending other providers.
- Persistent waits for your saved choice before showing On or Off and checks the main conversation again before saving. Thanks @PurpleMyst.
- If another chat fills the notebook before your save finishes, the whole save rolls back. Later cells no longer retry it or copy session-only values into the project.
- Values deleted in another chat no longer reappear when the notebook reloads.
- PCC no longer asks bots to rename their home chat after the first task.
- Turning off shell commands keeps Roam’s file reader available. If the agent lacks `apply_patch`, it keeps any Roam editing tools you gave it.
- Nested AGENTS.md can now see which folders a search in a cell found, so their instructions arrive with the results.
- Models that send JSON now see an example of the expected `exec` arguments. A valid cell still runs if the model also sends an empty `input` field.
