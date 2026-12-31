# Ask

Ask lets agents raise structured multi-choice questions and manual handoff requests in Pi Roam's native Inbox, and provides optional `/grill` and `/fold` slash commands.

## Effective settings inspection

Use `howaboua__ask__settings__status` (read-only) to inspect the active Ask configuration in the current session, even when the `ask` tool itself is disabled:

- `enabled`: whether `howaboua__ask__settings__ask` is active in this session.
- `grill`: whether `/grill` command instructions are enabled.
- `fold`: whether `/fold` command instructions are enabled.

## Raising questions and handoffs

When `enabled` is true, call `howaboua__ask__settings__ask` (pass `{}` for compact usage). Subagent questions can also be supervised from the main conversation while human decisions remain in Inbox.

- Use **Ask** for Inbox decisions, `/grill`, `/fold` and manual handoffs.
- `delivery: "wait"` pauses the calling conversation until the Inbox request settles, even in Persistent mode. Finish independent work first. This is the default. Handoffs always wait.
- Use `delivery: "steer"` only when independent, reversible work can continue. For example, ask which draft to publish while checking the links in both. Wait for the answer before publishing. A background question can outlive the turn, even after Stop.
- Use an interactive **Card** (when available) for non-blocking visual exploration, tables, calculators, or live forms in chat.

## `/grill` plan workflow

During `/grill`, the agent researches between rounds and maintains a concise plan (goal, agreed decisions, tradeoffs, user reasoning, open questions, next steps):

- When Markdown Documents (`pi__markdown_documents__document__make`, `write`, `edit`) are available in the session, the plan is created/updated as a native Roam Document and opened beside chat via `pi__things__workspace__open` for inline comments on desktop and phone.
- When Markdown Documents are not available, `/grill` falls back to saving `docs/<short-name>.md`.

## Requesting settings overrides

`Ask` (`howaboua.ask.settings`) is an overriding configuration Thing. When Ask or a slash command is turned off for the current place, request an override through Roam's native Make flow:

```ts
pi__things__workspace__request({
  kind: "howaboua.ask.settings",
  prefill: {
    name: "Ask",
    input: { enabled: true, grill: true, fold: true },
  },
});
```

Omitted fields inherit from the nearest active Ask setting above the workspace.
