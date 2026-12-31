---
name: agent-tool-design
description: "Read before creating, reviewing, or refining a tool exposed to an agent."
---

For a Pi tool, also read `references/pi.md`.

## Start from what the agent knows

- Prefer canonical tool names and argument shapes already in the target model's training; treat a familiar schema as a runtime binding and state only meaningful local deviations.
- Give an unfamiliar capability an obvious action name and familiar inputs. When unsure, present the bare contract first and add only what the model failed to infer.

## Fix model choices at the model boundary

- When the implementation already supports the right behaviour but the model chooses wrongly, fix the name, default, field description, or guidance before adding runtime heuristics or state.
- Before changing a tool contract for external behaviour, exercise the actual route. Accepted fields and public docs do not prove the route honours them. Separate body controls from prompt-mediated behaviour.
- Describe choices in terms of user intent, not just mechanics ("Use false only while continuing other work", not "False returns immediately"). Test paired natural requests across the decision boundary before changing implementation.

## Recognise telegraphic prose

Judge the passage by what carries meaning, not sentence length or token count. Concise prose keeps the grammar. Telegraphic prose lets context, position and punctuation supply some of it.

- Normal: “The patch passed the tests on Linux. I haven’t tested it on Windows yet and must do so before merging.”
- Concise: “The patch passed on Linux. Windows is untested. Test it before merging.”
- Telegraphic: “Patch: Linux PASS; Windows untested. Windows validation required before merge.”
- Extreme shorthand: “LNX✓ WIN? MERGE⛔” The question mark loses the distinction between untested and inconclusive.

Look for a pattern: omitted subjects, articles and auxiliaries; verbless states; compound nouns (“session restore handler”); shifts from observation to command to obligation. “Response empty → skip parsing. Report status. Raw body MUST remain private.” The arrow links condition to action. A complete sentence can belong in the sequence. A lone imperative proves little.

For operational guidance, drop only what the reader can recover. Keep actors where authority matters, exact identifiers, negation, exceptions and recovery steps. Avoid fused words and private codes. Read the result back as ordinary prose: same actor, trigger, action and force? If two readings fit, restore the missing words.

Keep this register out of replies to people and prompts meant to model a conversational voice unless explicitly requested.

## Keep the decision surface small

Prefer a stable deferred contract (`{}` returns current arguments and tool-specific guidance) for unfamiliar multi-action tools or state-dependent schemas. Preserve familiar native contracts and simple self-explanatory schemas instead of wrapping them for uniformity. For prompt or tool-vector changes, load an applicable prompt-caching skill.

For tools with deferred discovery, silently discard known presentation hints when the chosen action does not use them. Normalize at the input boundary and keep execution types strict. Reject arguments whose omission could change the target, action, scope, safety, or intended result. Do not blanket-ignore unknown fields.

- Give one tool one coherent job; extend an existing tool rather than adding overlapping alternatives.
- Use the plain name (`writing`, not `roam:writing`). Resolve duplicates by the host’s precedence rules. Qualify only names that still need disambiguation.
- Would the agent choose or act differently without this detail? If not, omit it. That includes storage paths, providers, models, IDs, scopes, setting names and internal modes.
- Require only the minimum valid input; add an optional field only when omission has a deterministic meaning. Prefer conventional names (`cmd`, `path`, `query`, `cwd`, `message`) and small closed enums.
- Never invent a field solely to splice ordinary intent into an existing prompt; attach concise guidance to the prompt field instead. If a field needs a paragraph, remove it, rename it, or rethink the boundary.

## Let the schema speak and reject bloat

- Do not narrate types, requiredness, enums, defaults, or limits already in the schema. Omit self-evident descriptions; write necessary ones as compact fragments (`Cwd`, `Wait ms`, `Truncate`) attached to the narrowest field, without cosmetic punctuation or Markdown. Keep safe compatibility aliases in argument preparation, not the schema.
- Cull existing model-facing text before adding anything, judging the assembled tool block rather than individual fields. Each fact gets one representation per active mode across usage, descriptions, schemas, snippets, guidelines, and discovery results.
- Keep standing inventory to one short capability or exact usage line and put detailed actions, optional fields, and examples in `{}` discovery; put rare invalid-state recovery in precise runtime errors.
- Every standing instruction must name the concrete wrong decision it prevents and why the name, schema, discovery result, or error cannot prevent it. "Preserve metadata", "feature parity", and "might help" do not justify prompt growth.

## Return useful state

- Treat every return and error as a next-action contract: on success return needed state (and a newly available action when useful, not generic workflow advice); on failure use the host's error mechanism, distinguish no change from partial completion, and state practical consequence, what remains available, and a valid next action.
- Distinguish running, cancelled, truncated, empty, and completed work when the next action differs. Bound large output, make truncation visible, and return a way to retrieve omitted content.
- Keep implementation diagnostics and render-only detail out of model-facing text, and leave account, auth, and configuration decisions to the user.

## Validate

Inspect the exact schema and prompt text sent to the model, applying the bloat gate to unchanged text as well. Check valid calls, invalid calls, neighbouring-tool selection, empty output, failure, and continuation; optimize task success first, then token cost.
