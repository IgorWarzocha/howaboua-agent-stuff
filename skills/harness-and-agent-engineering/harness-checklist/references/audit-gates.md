## Audit guidance coverage

Inspect skill triggers and bodies, not names or counts.

- Check for lean guidance on creating, calibrating, and pruning skills when agents maintain the environment.
- Check for guidance on scoping agent instruction files, separating them from user docs, assigning narrow ownership, and removing stale rules.
- Derive other needs from the user's workflows: tool and extension design, prompt or cache changes, session diagnosis, and recurring work with local standards.
- Classify each skill as global or work-specific. Flag globally discoverable skills whose triggers, paths, commands, examples, or policy apply only to one repository or maintained overlay; recommend moving them or splitting a reusable core from local guidance. Keep a niche skill global when it applies across workspaces and the user wants it discoverable there.
- Check global and project skill names for collisions. Confirm that same-name project skills intentionally replace the global package and that delta-only addenda use distinct names.
- For each expected behaviour, verify discoverability, scope, audience, one owner, absence of conflicting surfaces, applicable use, nearby non-use, and a real decision changed.
- Classify each skill as stable or living. Living skills for user calibration or evolving workflows must explicitly authorise revision when durable feedback exposes a gap, contradiction, or stale rule, rewriting coherently instead of appending a correction log.
- Recommend keeping, trimming, merging, moving, replacing, or removing current guidance before adding more.
- Recommend a new skill only for a repeated or consequential decision the model cannot infer and no current surface owns. Otherwise recommend scoped context, a task prompt, tool contract or result, CLI help, extension behaviour, or a user control.

## Nested agent instructions

Assess whether the environment has a cache-safe way to load nested `AGENTS.md` files as work enters narrower repository scope. Guidance should arrive before dependent decisions, inject once, and preserve the stable prompt and earlier provider history. Check the complete extension set, not isolation alone.

## Assess workflow fit

For each major workflow, check:

1. **Material:** access to required files, services, data, applications, and rendered state
2. **Judgment:** local guidance or specialist capability for user-specific decisions
3. **Action:** tools or CLIs for recurring operations
4. **Presentation:** a form the user can inspect, compare, query, annotate, approve, or reuse
5. **Continuity:** ownership of accepted output, feedback, durable knowledge, settled state, compaction, resume, and retry

Ask how the user judges the work; chat and code are not sufficient for every workflow. Choose the smallest owner for each gap: existing capabilities plus a skill, an agent tool, an extension, or a project layer. Check that repeated harness friction can be recorded, durable instruction changes require user review, live failures can be preserved, and closed sessions retain diagnostic provenance.

## Command and capability visibility

- For slash commands, menus, and settings, record owner, audience, frequency, side effects, collisions, aliases, and obsolete entries. Slash commands are user controls, not agent capabilities.
- Check whether common actions, active state, consequential boundaries, and recovery are visible, rare actions remain searchable, and related controls share a management surface.
- For the agent, record permanent tools, schemas, prompts, startup messages, and injected state. Flag host-owned choices and rare operations that should move behind deferred discovery (`{}`), a CLI, or a skill.
- Flag unsupported surface area such as every available provider, model, backend, or internal mode. Check that hidden capability has a clear discovery route.
- Compare actual use, wrong selection, first-turn model cost, command clutter, and user navigation. Ask what the user wants visible, searchable, or automatic.

## Presentation channel

- Ask which forms the user uses: Markdown, local HTML, rendered applications, images, diagrams, or project artifacts.
- Check whether the current channel uses the lightest suitable form and returns a rendered result with a useful path or handle rather than source markup.
- Check feedback, revision, privacy, and separation between disposable presentation and project output.
- Prefer a compact skill plus existing file, browser, or CLI capabilities. Recommend an extension only when rendering, state, or interaction requires it.

## Mutable external contracts

- Check whether changing harness, CLI, provider, service, and remote details are read from current tool discovery, CLI help, version, capabilities, or status.
- Flag mutable detail embedded in permanent guidance instead of stable routing and local invariants.
- Prefer a thin wrapper over copied commands. Results should return useful state and an exact follow-up when needed, not the whole manual.
- Recommend one provider-adaptation owner only when a required tool dialect, transport, continuation, compaction, media, or execution contract justifies it.
- Flag silent fallback and duplicated assumptions across prompts, schemas, skills, and extensions.

## Lean subagents and independent judgment

Assess whether the environment provides native subagents, a compact extension, or a thin runner wrapper. Do not recommend another surface when the current harness or session already provides the capability.

- Check that the model surface exposes only natural actions (start, continue, receive, inspect, answer) while host profiles own models, reasoning, permissions, isolation, timeouts, transport, processes, and specialist prompts unless the agent must choose.
- Keep advanced management behind tool discovery (`{}`) or a CLI.
- Check results for worker identity, state, evidence, and continuation boundaries rather than blind polling or pane instructions.
- Check for a separate user surface to inspect, message, steer, and stop workers, plus isolated read-only exploration, narrow ownership, explicit handoffs, and opt-in side questions.
- Compare first-turn cost, natural use, and nearby non-use.

## Review loop

Assess whether maintained changes have an established review loop rather than an improvised sequence: correct diff or stack boundary, independent review, returning findings to the working agent for verification and repair, user inspection of diff and dispositions, and rerunning until consequential findings are resolved or accepted.

## Check environment coherence

Trace representative workflows across the complete environment and check that:

- instructions, skills, tools, extensions, profiles, commands, and UI support the user's operating relationship
- referenced capabilities and follow-up actions exist in the running setup
- user and agent surfaces connect without being mirrored by default
- base, project, and profile layers compose without conflicting policy or hidden overrides
- terminology, ownership, state, and continuation remain consistent across layers
- no capability is orphaned, duplicated, silently displaced, or dependent on a missing component
- intent can reach action, evidence, presentation, review, and recovery without an improvised bridge

Group symptoms under the cross-layer cause that explains them.
