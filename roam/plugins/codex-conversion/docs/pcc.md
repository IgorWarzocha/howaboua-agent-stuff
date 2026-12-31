# PCC (Codex Conversion)

Brings TypeScript code cells (`exec`, `wait`), a project notebook (`.pi/notebook.ts`), targeted file patching (`apply_patch`), media inspection (`view_media`), cache-safe reasoning adjustment (`change_reasoning`), tool exposure controls, and chronological time reminders to a Roam workspace.

## Settings and workspace overrides

`howaboua.pcc.settings` is an overridable configuration Thing (`override: true`) controlling:

- **Code cells & notebook**: `cells`, `notebook`, and `allowShell`.
- **Model scope & overrides**: `modelScope` (`"all"`, `"automatic"`, `"selected"`) and per-model `modelOverrides` (`"provider/modelId": boolean`).
- **Media & reasoning**: `viewImageFallback`, `imageDescriptionModel`, `autoReasoning`, and `timeReminderMinutes` (`0` disables reminders).
- **Tool exposure**: per-tool `"direct"`, `"deferred"`, `"hidden"`, or `"disabled"` modes configured in Settings (inherited on overrides).

## Agent tools

- `howaboua__pcc__settings__status`: read-only inspection of effective PCC settings (`cells`, `notebook`, `allowShell`, `modelScope`, `modelOverrides`, `autoReasoning`, `timeReminderMinutes`, `viewImageFallback`, `imageDescriptionModel`, `toolExposure`) plus `currentModelInScope` and `currentModelKey`. Available even when the current model is out of scope.
- `howaboua__pcc__settings__apply_patch`: targeted file edits in the execution environment (in-scope models).
- `howaboua__pcc__settings__view_media`: accepts `{image: id}` for a Roam Image Thing or `{path: file}` for local images, audio and video (in-scope models; uses `imageDescriptionModel` when `viewImageFallback` is enabled for non-vision models).
- `howaboua__pcc__settings__change_reasoning`: temporarily raises reasoning effort for the current turn when `autoReasoning` is enabled on a supported model.
- `exec` / `wait`: runs TypeScript cells when `cells` is enabled on an in-scope model.

## Approval and security boundaries

Agents inspect PCC configuration read-only via `howaboua__pcc__settings__status` and cannot silently mutate settings. When a model is out of scope or needs `viewImageFallback` / `imageDescriptionModel`, an agent can request a prefilled override via `pi__things__workspace__request` targeting `kind: "howaboua.pcc.settings"` for a person to review and approve.
