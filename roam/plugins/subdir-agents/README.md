# Nested AGENTS.md

The agent gets a folder's `AGENTS.md` when it starts working there, not all of them up front.

```sh
pi-roam plugin install npm:@howaboua/pi-roam-subdir-agents
```

Roam already loads the `AGENTS.md` files at and above the folder you work in. This adds the ones further down, when the agent reads, edits or lists something near them. Each arrives once, and again when you change it. Your prompt cache stays intact, because nothing is added to the start of the conversation.

It looks at paths the agent wrote out. It doesn't guess what a script or a variable points to.

Turn it on or off per project or session. With [PCC](../codex-conversion), open **Steps** to see which files a cell loaded.
