# Pi Ask

Lets the agent ask you proper questions instead of burying them in a wall of text.

```bash
pi install npm:@howaboua/pi-ask
```

You need the latest Pi and Node.js 22.19 or newer. It's part of `pi-extensions` and `pi-stuff`.

## How it behaves

Several questions come in one panel, a tab each. Pick an answer, pick several, write your own or add a comment. **Other/rephrase** without any text asks the agent to put the question another way.

The agent waits for you, or carries on with something harmless and picks up your answers when they come. Questions survive a reload.

For work only you can complete, such as sign-in, authorization, hardware access, or another manual step, the agent can open a handoff and wait until you mark it done or unable to complete.

With [Shepherdr](../shepherdr), the agent in charge sees a worker's question and may answer it. It can't confirm a step you were asked to do yourself.

## Prompt commands

- `/fold [report]` turns a long report or structured list into one interactive disposition prompt per item.
- `/grill [idea]` investigates an idea, asks successive decisions, and keeps the agreed plan in `docs/`.

Both templates are enabled by default. The extension creates `ask.json` under Pi's agent directory on first load. That is `~/.pi/agent/ask.json` by default. `PI_CODING_AGENT_DIR` changes the agent directory.

```json
{
	"grill": true,
	"fold": true
}
```

Set either value to `false`, then run `/reload`, to hide that template. The same configuration applies when pi-ask is installed through `@howaboua/pi-extensions` or `@howaboua/pi-stuff`.

## TUI controls

The panel uses Pi's active keybindings. The defaults are:

- `Up` / `Down`: move through choices, free text, and comments
- `Enter`: choose or edit the focused item, or save an edit
- `Left` / `Right`: move between prompts and the review tab. Submitting an incomplete review returns to the first unanswered prompt
- `Tab`: advance, using `Other/rephrase` when the current prompt is unanswered
- `Esc`: dismiss the panel

Configure the corresponding `tui.select.*`, `tui.editor.cursorLeft`,
`tui.editor.cursorRight`, and `tui.input.*` actions in Pi's
`keybindings.json`.

