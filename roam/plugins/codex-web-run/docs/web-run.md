# Codex Web Run

Web and image search plus page navigation (`open`, `click`, `find`) backed by an OpenAI Codex OAuth provider, available to any model in the workspace.

## Settings and provider requirement

Use **Enabled** in `howaboua.web.settings` to turn `web__run` on or off for the current place. Web Run sends requests directly to Codex search with the model ID `gpt-6.3-astra`. Searches count towards your ChatGPT subscription.

Codex Web Run stores no credentials of its own. It reuses a signed-in OpenAI Codex OAuth `ModelProvider` available in the same place (either Roam's built-in OpenAI Codex provider or another Codex OAuth provider).

## Agent tools

- `howaboua__web__settings__run` (`web__run`): runs web or image searches and opens, clicks, or searches within referenced pages (`search_query`, `image_query`, `open`, `click`, `find`). Available when enabled for the place.
- `howaboua__web__settings__status` (`web_run_status`): read-only inspection returning `{ enabled, model, codexReady }`. Available even when `enabled` is `false` and never triggers an OAuth request.
