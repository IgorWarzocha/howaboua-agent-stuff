# Suggestions

Suggestions drafts a follow-up message in the composer after an assistant reply. People decide whether to insert, edit, or dismiss the draft.

## Effective settings inspection

Use `howaboua__suggestions__settings__status` (read-only) to inspect the active Suggestions settings in the current session:

- `enabled`: whether post-reply draft generation is active.
- `instructions`: active drafting instructions.
- `customModelConfigured`: whether a separate suggestion model is configured (model choice and billing stay human-only in Settings).

## Requesting settings overrides

`Suggestions` (`howaboua.suggestions.settings`) is an overriding configuration Thing editable by people with Editor access. Agents can propose enabling/disabling Suggestions or customizing instructions via Roam's native Make request:

```ts
pi__things__workspace__request({
  kind: "howaboua.suggestions.settings",
  prefill: {
    name: "Suggestions",
    input: {
      enabled: true,
      instructions: "Draft concise next steps based on the last answer.",
    },
  },
});
```

Omitted fields and the suggestion model inherit from the nearest active Suggestions setting above the workspace. Only people can change the suggestion model in Settings.
