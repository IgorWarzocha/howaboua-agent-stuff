Read before building or changing anything a person sees in Roam.

## Find the native part first

Paths are inside `@earendil-works/pi-roam`. `docs/ui-extension-points.md` lists every slot, `docs/recipes.md` has working code for most of these. Imports: rows and sheets from `/v1/web`, the rest from `/v1/web/<area>` (`transcript`, `coding`, `mentions`, `preferences`, `environments`, `things`).

| You need | Use |
| --- | --- |
| Settings, or any list of labelled lines | `RowList` with `CheckRow`, `SwitchRow`, `PickRow`, `InputRow`, `ValueRow`, `TextRow`, `ActionRow` |
| A group title | `RowHeading` |
| Search above a list | `SearchField` |
| A document people or agents edit | A Roam Page (`pi.markdown-documents`), or `TextEditor` with `useCollabText`. Versions and shared editing come with it |
| Something beside the chat | `sidePart` in `SessionParts` |
| A control by the composer | `composerPart` |
| A row in Pi's own Settings, a person's preferences, a machine | `PiSettings`, `preferenceView`, `MachineSettingsParts` |
| A sidebar entry | `CodingRailSections`, `CodingRailActions`, `CodingRailRows` |
| `@` something | `thingMention`, `mentionType` |
| A tool call's look in the chat | `toolCard` |
| Are you sure | `ConfirmPopover`, `ConfirmSheet` |
| Asking a person for access, a secret, a decision | Roam's requests in the Inbox |
| Empty, refused, failed | Elanor's `EmptyState`, `NotAvailable`, `ErrorLine`. Loading draws nothing or a placeholder, never the empty state |
| An agent at work, a chat's status | `WorkingMark`, `SessionMark` |
| One view of things from several places | Extend the list that already shows them, rows opening each thing's own settings. `RowSheet` for a list in a sheet |
| Buttons, tabs, chips, tooltips | `@earendil-works/elanor-react` |

Then open the Roam plugin closest to yours under `plugins/` and copy its structure. `plugins/things/rows.tsx` and `rows.module.css` are the row grid. Nothing fits → say which part you checked and what it lacks before drawing your own.

## One place per thing

- Settings and managing the same thing share one screen. Never a page plus a settings entry that leads nowhere useful, and never a pane that is empty because the real one is elsewhere.
- A shared setting goes on the thing. A personal one (shortcuts, own voice, what I see) goes in Preferences. Sections follow the main purpose: a provider that adds one tool is still a provider.
- Count the entries your plugin adds to the sidebar, "+ New" and Settings. More than one needs a reason. A kind with a view gets a sidebar row for every thing: use `views: []` when people reach it another way.
- Settings kinds fold. See `AgentTools` and `PluginSettings` in `roam/plugins/AGENTS.md`. Tabs only when there is something behind each.
- Say in one sentence what a switch changes for the person. Can't, or it repeats turning the plugin off or **Disable here** → no switch.
- Edit in place. No dialog for a simple setting.
- Lists update on their own through `useWatch`. No refresh button, except for files on disk that Roam can't watch.
  Everything drawn from the data updates, including links, counts and side panels.
- Leave out what Roam already shows next to it, and buttons that repeat what happens anyway.
- Labels say what the person gets. "Default", "Tidy up" or an internal name says nothing. Text must make sense to someone who doesn't code and has only this plugin.
- Same-named things show where they live, such as the project beside a bot's name.
- Names people know stay. Renaming a visible thing is a decision for the user.

## In the chat

- Most rows only tell the person that something happened. One quiet line, details behind it. Cards are for decisions, failures to act on and results the person asked for.
- Check it at Roam's lowest detail level. Follow that setting. Don't add your own.
- Messages the plugin writes for the agent never look like a person wrote them.
- The composer is for writing and sending. Its row is narrow: an icon at most, and only for something used while writing. Status and logs go in a side pane.
- Changes to Roam's own screens belong in UI Tweaks.

## Look

- Two text styles: `--semantic-typography-ui-primary` and `--semantic-typography-ui-secondary`. Group titles are the small one. The page already has its title, so don't add another.
- Colours, spacing and radii from `--semantic-*` tokens. CSS arranges things. It doesn't restyle them.
- No taglines, eyebrows, helper text or migration notes. Longer explanations go in `<plugin>/docs/<topic>.md`, with `"docs"` in `package.json` `files`, where agents can find them.
- Buttons are icons, not words. A row in a list (`ActionRow`) keeps its label. Icon buttons need a tooltip and an accessible name. Escape closes a popup and returns focus. A theme change keeps the draft and focus.
- Long names wrap or shorten. Check a narrow side pane as well as a phone.
- Hide frontmatter, IDs and other plumbing.

## Before you say it's done

1. `bun run look <plugin>` in `roam/`. Replace each hit with the native part or have a reason.
2. Load it yourself: `pi-roam apply`, then `pi-roam plugin list`. No plugin may say failed. Types and plugin checks miss some build failures.
3. Open it in the real Roam at desktop and phone width, light and dark. Take a screenshot of a native screen of the same type and put yours beside it. Different text sizes, row heights or heading styles are bugs.
4. Start from Home, find it the way the user would, and do the whole job once. Can't without knowing the code → not done.
5. Remove your test things.
