# Ask

Lets the agent ask you proper questions instead of burying them in a wall of text.

```sh
pi-roam plugin install npm:@howaboua/pi-roam-ask
```

Questions arrive together as one request in your Inbox. Pick an answer, pick several, write your own or add a comment. **Other/rephrase** without any text asks the agent to put the question another way.

- **It waits** for your answers when it can't go on without them.
- **It carries on** when it can, and picks up your answers when they come.
- **It hands you a step** only you can do, such as signing in somewhere, and waits until you say it's done or can't be.

Anyone who can answer in the session can reply, and the first answer counts.

## Subagents

When a subagent asks something, you get the question and the main agent hears about it. The main agent may answer if it knows. It can't confirm a step you were asked to do yourself, and your answer always wins if you were first.

## Commands

- `/grill <idea>` questions you about an idea and opens the plan beside the chat. If Markdown Documents is unavailable, the plan goes in `docs/`.
- `/fold <report>` turns a long report into decisions you can click through.

Turn the tool or either command off in Ask's settings.

## On a call

With [Live Voice](../live-voice) you hear that a question is waiting. The question itself isn't read out by Ask. Other voice plugins can [do the same](../../../docs/extension-apis.md#pi-roam-plugins).
