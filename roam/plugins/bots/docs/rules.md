# Bot rules

Bots follow a two-tier rule model: human-locked Hard Rules that take effect immediately, and editable Working Rules stored as a Roam document.

## Hard rules

Hard rules are set by people and cannot be created or edited by agents. They apply on every turn (including subagents) without waiting for a fresh start, and supersede Working Rules, chat instructions, and the bot's own decisions.

Hard rules stack cumulatively from outermost place to innermost:

1. **Global / Project hard rules (`howaboua.bots.rules`)**: add a `Bot hard rules` thing at Global (`Pi`) or any Project. Every unhidden rules thing along the path applies in order.
2. **Per-bot hard rules (`BotKind.rules`)**: configured in the bot's own Settings and applied after any inherited place hard rules.

If no place or per-bot hard rules are written, Roam's default hard rules apply. Capability switches (`may.agents`, `may.ideas`, `may.curious`) are enforced by the server and reported alongside hard rules.

## Working rules

Each bot has a **Working Rules** Markdown document (`pi.markdown-documents`) in its home session alongside `Me`, `People`, `Decisions`, and `Curious`. Both the bot and people with write access can edit it to capture operating habits.

Working Rules are loaded into the main conversation once per window (keeping prompt caching intact) and are always subordinate to Hard Rules.
