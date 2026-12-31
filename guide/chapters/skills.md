# Use a skill in Pi or Cursor

Give Pi a muddled notice and ask it to rewrite it, then use a different skill to check what a reader might misunderstand. Each skill is a set of instructions the agent can reuse. You can call one by name without explaining your editing process every time.

## Try two skills on one draft

If you already have `@howaboua/pi-skills` or `@howaboua/pi-stuff`, skip the installation. Otherwise, with [Pi installed](terminal.html), add the [Foundations package](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/skills/foundations) in your terminal:

```sh
pi install npm:@howaboua/pi-skill-foundations
```

Start Pi or run `/reload` in your open session. Put the skill name and your request in the same message:

> /skill:writing Rewrite this as a short sign for the library door. Keep the dates. "In light of refurbishment activities, normal library services will be unavailable from 4 May to 6 May inclusive. Returns can be deposited in the box outside."

Check that the sign still tells people where to leave books while the library is closed. Now ask for a review:

> /skill:non-code-review Read the sign as someone with a book due on 5 May. What question does it leave unanswered? Don't rewrite it yet.

If the reviewer wonders whether late fees still apply, check the policy before adding a promise to the sign.

Pi can also pick a skill when your request matches its description. Use `/skill:writing` when you want to be sure. If Pi can't find it, run `pi list` in a terminal to check which package you installed. Restart Pi without `--no-skills` and try the full command even if it doesn't appear in suggestions.

## Choose how much to install

Foundations also covers communication and making your own skills. To get all four general-purpose packages together, choose the [skills bundle](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/pi/bundles/skills) instead:

```sh
pi install npm:@howaboua/pi-skills
```

It adds code review, troubleshooting for agent sessions and control of a Chrome-family browser. The [browser skill](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/skills/chrome-cdp) needs Node.js 22 or newer and remote debugging. It can read and act on signed-in tabs.

For just one of those jobs, install the corresponding package with `pi install`, as in the Foundations example:

- `npm:@howaboua/pi-skill-code` for making and reviewing code changes.
- `npm:@howaboua/pi-skill-harness-and-agent-engineering` for investigating why an agent or tool keeps failing.
- `npm:@howaboua/pi-skill-chrome-cdp` for working with a real browser tab.

Choose `@howaboua/pi-stuff` if you also want the general-purpose extensions. `@howaboua/pi-extensions` alone doesn't include the skills bundle. [Omarchy workstation help](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/skills/omarchy-help) is a separate install.

## Let Pi find a skill by topic

If you have just a few skills, Pi's usual list is enough. With [Better Skills Tool](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/pi/extensions/better-skills-tool), Pi sees the categories first. It can look inside one category and read just the skill or reference it needs.

In terminal Pi, the Extensions and Stuff bundles already include the tool. Otherwise, install it and restart Pi:

```sh
pi install npm:@howaboua/pi-better-skills-tool
```

The tool doesn't supply the skills. In a trusted project, group your own skills under `.pi/skills/<topic>/<skill>/SKILL.md`. For example, with `.pi/skills/editing/signs/SKILL.md` in place, try:

> List the editing skills available in this project. Read the signs skill and use it to review the library notice.

## Keep skills in Roam

In [Roam](roam.html), the owner can install [Better Skills for Roam](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/roam/plugins/better-skills-tool):

```sh
pi-roam plugin install npm:@howaboua/pi-roam-better-skills-tool
```

With the [development version](package-pi-roam-better-skills-tool-dev.html), you write skills in Roam itself. You can also ask for one in a chat:

> When I paste meeting notes, I want decisions first, then who does what, then open questions. Make a skill of that.

Find it under **Skills** in the sidebar. Choose **⋯ → Move to → Global** and every chat can use it. Paste some notes into a new chat to try it.

To include skills from connected MCP servers in Roam's list, you need the development versions of [Better Skills Tool](package-pi-roam-better-skills-tool-dev.html) and [MCP Client](package-pi-roam-mcp-dev.html). Roam still asks before Pi reads a server skill.

## Try the same review in Cursor

Use [h-stack](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/cursor/plugins/h-stack) for Cursor. You don't need Pi. If local plugin imports are allowed, download the [development version (ZIP)](https://github.com/IgorWarzocha/howaboua-agent-stuff/archive/refs/heads/dev.zip) and extract it. Copy the whole `cursor/plugins/h-stack` folder to `~/.cursor/plugins/local/h-stack`, including its hidden files. Reload the window and look for **h-stack** in **Customize**. If it doesn't appear, check that you copied the files rather than linking to the original directory.

Paste the sign with this request:

> Use the non-code-review skill to check this library sign. Tell me what a borrower might misunderstand.

For a one-off review, stop there. Cursor's `/tune-comms` command saves writing preferences for future work in the current project. Run it only if you want to change the project's standing instructions.

## Read a skill without installing Pi

With Node.js 22.19 or newer, [Better Skills](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/mcp/skills) can browse a trusted folder of skills. If you skipped the Cursor example, [download the ZIP](https://github.com/IgorWarzocha/howaboua-agent-stuff/archive/refs/heads/dev.zip) and extract it first. Open a terminal in the extracted folder that contains `skills` and run:

```sh
npm install -g @howaboua/better-skills
better-skills --root ./skills list foundations
better-skills --root ./skills read writing
```

The first query lists the available skills. The second prints the writing instructions. To let another [MCP client](mcp.html) read them, use `better-skills` as the command with three arguments: `--root`, the full path to the `skills` directory and `mcp`.
