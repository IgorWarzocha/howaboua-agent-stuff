# Better Skills

Agents browse skills by category and read only what they need. You can keep skills in Roam, on disk or both.

```sh
pi-roam plugin install npm:@howaboua/pi-roam-better-skills-tool
```

## Make a skill

Open **Your preferences → Better Skills**. Choose **Global** to share a skill across projects, a project for its chats, or a single chat. Choose **New skill**, give it a name and write the instructions. Add a category such as `writing` or `customer-support`, then choose **Create and open**.

The skill is a Roam document. Edit it directly. In the place where you created the skill, choose **⋯ → Add reference** for material the agent should read only when needed. The agent needs read access to the skill and each reference.

Filter by category to find a skill. Changing the category doesn’t move it to another project. When names match, the chat’s skill takes precedence over the project’s, then the global one.

## Use skills from disk

Roam’s built-in **Skills** settings control **Home folder skills** and **Project skills**. Turning off project skills also hides project skill documents from the agent. Global and chat documents don’t need a working folder.

To group file skills by category, put each one in `<category>/<skill>/SKILL.md` under a skills folder. Uncategorised skills work too.

Upgrading keeps your custom directories and exclusions. If a directory stops contributing skills, check Roam’s switches first. **Reset to Roam defaults** clears custom paths and exclusions without changing those switches.
