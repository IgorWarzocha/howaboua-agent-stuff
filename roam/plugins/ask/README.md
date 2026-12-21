# Ask

Ask collects independent answers in one Pi Roam Inbox request. Each prompt has a title, optional body and optional choices. People can select one answer, select several with `multiple: true`, write their own answer or add a comment. Choosing **Other/rephrase** without writing an answer asks the agent to rephrase, split or follow up.

Eligible participants can answer. The first answer settles the request. Anyone who can read the conversation may see the reply.

In PCC Code and Notebook modes, use `tools.ask({ prompts })` when listed by `api()`. If another tool shares the short name, use `tools.howaboua__ask__settings__ask({ prompts })`. Each choice has a `label` and an optional `description`. For a single question that needs only a written reply or one choice, Roam’s built-in `pi__things__workspace__ask` returns a receipt immediately.

- **Wait** (default): the tool returns your answers in prompt order. Declining dismisses the request. Stopping a waiting call withdraws its open request. A native Roam wait can resume after a worker restart. PCC Code and Notebook cells cannot replay safely, so a restart abandons their nested waits.
- **Steer** (`delivery: "steer"`): the agent can keep working. Your answers reach the same conversation at its next turn boundary, even after the worker restarts.
- **Handoff** (`handoff: true`): the agent waits for you to confirm a manual step. Without custom choices, it offers **Done** and **Could not complete**. A handoff cannot use steer.

## Settings

**Enable Ask tool** makes `ask` available. The **/grill** and **/fold** switches tell the agent how to handle those commands when you type them. They do not register composer completions.

- `/grill <idea>` asks focused questions and updates a plan in `docs/` after each round.
- `/fold <report>` turns independent decisions into Inbox questions.
