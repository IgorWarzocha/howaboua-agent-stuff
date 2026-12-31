---
name: harness-checklist
description: "Read before auditing a coding-agent harness environment and recommending improvements."
---

Perform a read-only audit. Establish what the harness provides natively before assessing its surrounding environment. Do not count native capabilities as additions or recommend rebuilding them by default. Judge capabilities, not package names. Do not install, remove, edit, enable, or reconfigure anything during the audit.

## Establish the audit

Use the request and known environment to bound the audit. Select only the gates that bear on the requested workflows; do not turn a focused audit into a full-environment survey. Ask only for missing decisions or context that cannot be recovered from evidence.

1. Locate the harness working set from supplied paths and environment records (monorepo, assembly directory, or maintained copy folder). If none exists, record the limitation and recommend one; do not assemble it unrequested.
2. Reconcile three views: capabilities native to the harness, the exact user and agent toolkit exposed in this session, and additions in the working set. Mark each as native, active from working set, active from another source, available but inactive, generated, obsolete, or absent. A folder does not prove exposure, and one session does not prove the complete setup.
3. When startup overhead is in scope, run a fresh visible session with one trivial turn (`Reply only with hi`), record provider-reported prompt input and model-visible surface, and compare against a native baseline with model, reasoning, cwd, and prompt held fixed. Treat the difference as permanent startup overhead, not a quality score.
4. Map reported friction and expected behaviour to the affected workflow and inspect representative project folders or overlays before calling a capability missing.
5. Establish what the agent may do silently, report afterward, ask before doing, or hand back from existing policy. Compare that contract against instructions, approvals, restrictions, extension behaviour, notifications, and recovery; flag unwanted ceremony and invisible automation.
6. Trace global and scoped context, skills, extension prompts, tool guidance, and templates through real load paths to find conflicts, duplication, shadowing, misplaced scope, and double-loaded behaviour.
7. Group extensions, tools, skills, CLIs, scripts, slash commands, and host behaviour by job and audience. Identify one behavioural owner; prefer a CLI or CLI plus skill when hooks, state, UI, or tool registration add nothing.

Credit a working capability regardless of where it lives, and recommend an addition only for a remaining gap.

Read `references/audit-gates.md` for the domain gate checklists relevant to your scope (guidance coverage, nested `AGENTS.md`, workflow fit, command/capability visibility, presentation channels, mutable external contracts, subagents, review loop, and cross-layer coherence). When a gate needs deeper instruction, tool, extension, cache, or session analysis, load an applicable specialist skill for analysis only—do not implement remediation during the audit.

## Write the audit

Write the audit in one agreed place. Prefer a Roam Markdown document when available, or a Markdown file for a repository deliverable. Create no other artifact or environment change. Include:

- scope, evidence sources, work-specific layers, and limitations
- the user's workflows, operating relationship, and reported friction
- confirmed strengths
- findings ranked by effect on the user's work
- for each finding, current evidence, mismatch, suggested owner and surface, expected benefit and overhead, and how a later change should be validated
- gaps that need more evidence or another project folder
- suggested dispositions: keep, remove, trim, merge, move behind discovery, separate into a profile, or change

Do not score maturity or force a finding for every section. Prefer subtraction and clear ownership. Stop after presenting the audit for user review. Implement nothing unless the user makes a separate request.
