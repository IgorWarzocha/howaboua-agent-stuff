# Pi Subdir Agents

The agent gets a folder's `AGENTS.md` when it starts working there, not all of them up front.

```bash
pi install npm:@howaboua/pi-subdir-agents
```

It's part of `pi-extensions` and `pi-stuff`.

Pi loads the `AGENTS.md` files at and above the folder you start in. This adds the ones further down, when the agent reads or lists something near them, from the outside in. Each arrives once, and again when you change it.

Nothing is added to the start of the conversation, so your prompt cache stays intact.

It looks at paths the agent wrote out, such as `cat src/file.ts` or `git -C src status`. It doesn't guess what a script or a variable points to.
