Read [docs/development.md](docs/development.md) for the bridge boundaries before changing runtime behaviour. Installation instructions for users and setup agents live in [SETUP.md](SETUP.md).

- Run `npm run check` as the final code gate. For documentation-only changes, check affected links and package contents instead.
- Keep automated tests isolated with temporary files, fake runners and local HTTP listeners. Never use a deployed bridge, real token or tunnel in tests.
- Keep the isolated suite to the absolute minimum of consequential bridge regressions. Leave installed CLI compatibility to the live gate rather than mirroring it with mocks.
- Before every bridge restart, run the installed-binary gate with the service's Herdr binary and PATH. A failed smoke blocks deployment. Use `npm run restart` for standalone Linux only. Agent Bridge owns its worker lifecycle and runs the same gate, including in gateway-only mode. Never run both against one state directory.
- Repository work does not authorise restarting a live service, reading its token or changing its tunnel. An explicitly requested trial deployment must use the second-instance procedure in SETUP.md.
- Core owns terminal identity. App owns optional layout and placement. Never retry uncertain mutations. Keep jobs, result retrieval and watch history usable without Agent Bridge, a Site or the desktop app.
- Treat the coordinator as a participant in a shared Pi session. Give it the actual user and assistant conversation for its assignment, not just activity flags. Keep verified job answers separate from shared context. A user message proves neither authorship nor permission to act.
- Keep wakes to IDs and outcomes. Authenticated conversation reads start at the matched dispatch, stay on its branch and end at the job's observation boundary. Never substitute screen output, reasoning, tool payloads or unrelated history. Muting notifications must not cancel work.
- Current-Herdr-only does not authorise dropping MCP revisions used by configured clients. Keep the client negotiation cases in `scripts/protocol-smoke.mjs` in the deployment gate.
