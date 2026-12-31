---
"@howaboua/pi-roam-codex-web-run": patch
---

**FEATURES**

- Agents can inspect active Web Run settings and Codex sign-in readiness (`status`) without triggering sign-in prompts.

**CHANGES**

- Web Run now uses GPT-6.3 Astra for every search. The Search model setting is gone and saved choices no longer apply.

**FIXES**

- Web searches through ChatGPT now report the supported Codex version instead of `0.0.0`.
