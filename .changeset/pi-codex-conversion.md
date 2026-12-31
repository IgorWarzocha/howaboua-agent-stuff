---
"@howaboua/pi-codex-conversion": patch
---

**CHANGES**

- Agents are prompted to look up unfamiliar tool actions and copy IDs from results.
- Before writing a cell, agents now see that `eval` and `new Function` are unavailable.
- Psychoscript cells support `AbortController` and give clearer errors for unescaped backticks.
- Agents are prompted to check available evidence before asking you to resolve an uncertainty.
- PCC no longer tells agents to split edits into one patch per file.

- A single `store()` result can now use all the space left in the notebook.
- When you steer during `exec` or `wait`, the agent can see your message sooner. The cell and any shell command keep running, and their output stays available. Thanks @isty2e.

**FIXES**

- The audio warning now describes the current model’s limits without recommending other providers.
- If another chat fills the notebook before your save finishes, the whole save rolls back. Later cells no longer retry it or copy session-only values into the project.
- Values deleted in another chat no longer reappear when the notebook reloads.
- Models that send JSON now see an example of the expected `exec` arguments. A valid cell still runs if the model also sends an empty `input` field.
