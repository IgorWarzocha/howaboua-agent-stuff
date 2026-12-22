# Ask

Ask collects independent answers in one Pi Roam Inbox request. Each prompt has a title, optional body and optional choices. People can select one answer, select several with `multiple: true`, write their own answer or add a comment. Choosing **Other/rephrase** without writing an answer asks the agent to rephrase, split or follow up.

Eligible participants can answer. The first answer settles the request. Anyone who can read the conversation may see the reply.

In PCC Code and Notebook modes, use `tools.ask({ prompts })` when listed by `api()`. If another tool shares the short name, use `tools.howaboua__ask__settings__ask({ prompts })`. Each choice has a `label` and an optional `description`. Titles and labels must be nonblank. Use distinct labels within each prompt and leave `Other/rephrase` to Ask. For a single question that needs only a written reply or one choice, Roam’s built-in `pi__things__workspace__ask` returns a receipt immediately.

- **Wait** (default): the tool returns your answers in prompt order. Declining dismisses the request. Stopping a waiting call withdraws its open request. A native Roam wait can resume after a worker restart. PCC Code and Notebook cells cannot replay safely, so a restart abandons their nested waits.
- **Steer** (`delivery: "steer"`): the agent can keep working. Your answers reach the same conversation at its next turn boundary, even after the worker restarts.
- **Handoff** (`handoff: true`): the agent waits for you to confirm a manual step. Without custom choices, it offers **Done** and **Could not complete**. A handoff cannot use steer.

## Optional voice announcements

During a Live Voice call, you hear when a question or handoff needs attention. Other voice plugins can listen too. It never sends the question or answers to the voice plugin. Steering requests stay silent. Ask does not play audio itself.

A receiver contributes a `VoicePromptListener` to the `VoicePrompts` registry on the session worker. Both are exported from `@howaboua/pi-roam-ask/contract`. The report is `{ id, active, prompt }`. Use the Inbox receipt ID to pair the initial notice with its clear. Announcements are live only and do not replay after a worker restart.

## Subagent questions

When a named subagent uses Ask, you get the Inbox request and the main agent gets a notice with the questions. Wait reports a blocker. Steer says the subagent is continuing. If the main agent is itself waiting for the subagent, it may see the notice only after you answer.

The main agent can list open requests with `tools.ask({ pending: true })` and answer within its authority using the reply template in the notice. An ordinary message doesn’t settle the request. An agent reply withdraws the Inbox request and reaches the subagent marked `answeredBy: "main"`. If you already answered or declined, your decision stands. Only a person can confirm a handoff.

## Settings

**Enable Ask tool** makes `ask` available. Type `/` at the start of a message to see enabled commands under **Ask**. The **/grill** and **/fold** switches control which commands appear. Instructions load only when you send the command. A Roam prompt template with the same name expands first.

- `/grill <idea>` asks focused questions and updates a plan in `docs/` after each round.
- `/fold <report>` turns independent decisions into Inbox questions.
