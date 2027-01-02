# Better Skills

Teach your agents how you want things done, once. Skills live in Roam, where you and your agents can write and improve them. Agents see a short list and read only what they need.

```sh
pi-roam plugin install npm:@howaboua/pi-roam-better-skills-tool
```

## Your skills

Open **Skills** in the sidebar and choose **New skill**. Give it a name, a description and a category. The description is what agents choose by, so say when to read it: "Read before writing release notes."

To hide the sidebar link without changing the skills agents can use, turn off **Show in sidebar** under **Preferences → Skills**. You can still manage skills in Settings.

Then write the instructions on the skill's page. Add files for examples, longer reference material or scripts. The agent gets them on its machine when it reads the skill.

Drag a skill to another category, or rename the whole category. **⋯** also moves a skill between Global, a project and a single chat. A skill works in its place and everything below it. When two have the same name, agents see the nearest one.

**Versions** on a skill's page shows every change and who made it. You can restore any of them.

Type `@` in a chat to hand the agent a skill yourself.

## Agents write them too

Ask an agent to remember how something is done and it can make a skill, or improve one that's already there. For a skill outside its own chat, it asks you for access first, unless it already has it.

**Skill creator** comes with the plugin and tells agents how to write a good one and where it belongs. Change it to your taste. If you delete it, it stays deleted.

## Skills in repositories

The page also lists the skills in your projects and your home folder, from the folders Pi, Claude Code, Codex, Gemini, Cursor and OpenCode use. Agents in Roam can read those too. You edit them where they live.

**Copy to Roam** makes a copy you can edit in Roam, and agents there use it instead of the file. **Home folder** can copy all of them at once. Skills with pictures, sound or more than 50 files stay on disk. **Copy to a repository** in a skill's **⋯** menu writes it into a project, for people who don't use Roam. The two copies don't stay in step.

Roam's own **Skills** settings switch skills from projects and from your home folder on or off.
