import { writeFileSync } from "node:fs";
import { registerCodexContextBriefing } from "../../pi-codex-wire/dist/developer-context.js";

export default function observe(pi) {
	registerCodexContextBriefing(pi, async (_ctx, _windowId, messages) => {
		writeFileSync("briefing.json", JSON.stringify(messages));
	});
	pi.on("context_with_system", ({ messages }, ctx) => {
		writeFileSync("context.json", JSON.stringify(messages));
		// Observe the final Pi context without sending a request.
		ctx.abort();
	});
}
