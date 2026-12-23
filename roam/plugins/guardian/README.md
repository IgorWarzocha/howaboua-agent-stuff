# Guardian

Hold back what an agent does until it's allowed.

~~~sh
pi-roam plugin install npm:@howaboua/pi-roam-guardian
~~~

There are no rules at first, so nothing changes until you add one. In Settings, open **Guardian** and choose **Add a rule**:

- **Applies to:** shell commands, or a tool by the name it has in Steps. `*` stands for anything, as in `mcp__linear__*`.
- **Only when it matches:** a regular expression, such as `git push|rm -rf`. Leave it empty for every call.
- **Then:** block it, ask you, or let a model check it.

When a rule asks you, a card with the whole call appears in the conversation and the Inbox. The agent waits for your answer, also over a restart of Pi. Your yes counts for that one call.

A checking model reads the recent messages and the call, then allows it, refuses it or asks you. It also asks you when it can't answer. It uses the conversation's model unless you pick another.

If several rules match, the strictest wins. Rules add up: those in Global also apply in every project and session, which can only add more.

## Good to know

- Rules cover the agent's tool calls, also those made from Code Mode and Notebook. They aren't a sandbox: a program that is allowed to run can do what it likes.
- A pattern looks at text. `rm -rf` doesn't match `rm -r -f`, or a script that deletes files.
- The terminal extension [Pi Codex Guardian](../../../pi/extensions/codex-guardian/) has its own rule file and reviewer. The two don't share settings.
