# Herdr distribution

The committed `mcp/` directory is the self-contained Agent Bridge distribution of the standalone package. Edit the repository's `mcp/herdr/` sources, stage any new files there and run `bun run herdr:sync` from the monorepo root. Commit both copies together. The root lint gate checks parity. Never symlink the distribution or copy a local installation, credentials or state.

Use the parent Agent Bridge service for the bundled worker. The standalone unit and restart command are for an independent installation only.

`bun run herdr:sync` also embeds the blank `skills/herdr-coordinator/SKILL.md` setup template in `../mcp/coordinator-guide.ts`. Never put an operator's completed profile in the shared template or edit the generated module.
