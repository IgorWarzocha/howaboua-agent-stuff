# Codex Web Run

Search the web and images, open pages, follow links and find text with Codex Web Run. In PCC Code and Notebook, call `tools.web__run` (two underscores).

Sign in to OpenAI Codex or Howaboua Codex in Pi Roam and enable Codex Web Run for the session. Ask the agent to search for a topic and cite the sources. Follow-up requests can use the references returned in that conversation.

Codex Web Run uses the connected provider’s HTTPS Codex endpoint and credentials. It defaults to ChatGPT and GPT-6 Luna. Set `PI_CODEX_MODEL` in the Roam worker environment to override the search model. Roam does not read the terminal agent’s `pi-codex-tools.json`.

Other Roam tools can call `await api.executeTool("howaboua__web__settings__run", args, context)` when Codex Web Run is enabled. Check `isError` before reading `structuredOutput`. Pass the caller’s context so cancellation reaches the search.
