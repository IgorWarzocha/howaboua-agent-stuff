# Guardian

Guardian enforces human-configured rules on tool calls, semantic actions, and shell commands (`block`, `ask`, `review`, or layer-local `allow`).

## Cumulative rules and precedence

`Guardian` (`howaboua.guardian.rules`) stacks down the workspace tree. Adding a Guardian rule set in a project or session adds to the rules inherited from above; a lower rule set can tighten checks, never remove or weaken an inherited lock.

Each rule matches one of:
- **Shell commands** (`tool: ""`) across shell execution tools,
- **A semantic action** when an installed plugin describes its actions (e.g. `browser.user`, `browser.upload`, `sites.deploy`, `discord.send`, or `*` globs such as `browser.*`), or
- **A raw tool name** (`tool` supports `*` wildcards such as `mcp__linear__*`),

filtered by an optional regular expression (`pattern`, or `""` for every call).

Inside a single Guardian rule set, each subject (raw call or each classified semantic action in a batch) is evaluated independently with `block > allow > ask > review`. Across subjects and across stacked ancestor-to-child rule sets, the strictest verdict always wins (`block > ask > review`). An `allow` rule only exempts `ask`/`review` rules in the same rule set and never overrides a `block` rule or an ancestor rule set.

## Inspecting effective rules

Use `howaboua__guardian__rules__status` (read-only) to inspect the effective stacked rules and checking model in the current session:

- `active`: whether any restrictive (`block`, `ask`, or `review`) rules are currently active.
- `ruleCount`: total number of stacked rules in effect.
- `rules`: effective `{ tool, pattern, action }` entries.
- `reviewer`: configured `{ provider, model }` checking model, or `null` for the conversation's own model.

Agents cannot modify, disable, or bypass Guardian rules.

## Requesting new rules

Only people with Editor access can create or edit `howaboua.guardian.rules`. When a new rule layer would help, an agent can propose one for human review via Roam's native Make request:

```ts
pi__things__workspace__request({
  kind: "howaboua.guardian.rules",
  prefill: {
    name: "Guardian",
    input: {
      rules: [{ tool: "", pattern: "git push|rm -rf", action: "ask" }],
    },
  },
});
```

## Approvals and sharing

When a rule triggers `ask` (or a `review` check defers to a person), Guardian raises a native Inbox approval request with:
- **Allow once**: approves only this call.
- **Allow for session** (`ask` rules only): remembers an exact session-scoped allowance for that matched rule and target (persisted across worker restarts, automatically invalidated if the rule changes, and never bypassing `block` or other matching rules).
- **Save as rule**: shown only to people with Editor access on the owning Guardian rule set, naming its exact place before adding a narrow `allow` exception.
- **Deny**: blocks the call.

Any participant in the shared place where the session runs can answer approval prompts; only Editors on the owning rule set can save rules.
