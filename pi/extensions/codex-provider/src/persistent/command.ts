import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { recordCodexReasoningUpdate } from "../adapter/reasoning-updates.ts";
import type { CodexProviderRuntime } from "../extension/runtime.ts";
import { registerPersistentCommand } from "../shared/persistent-mode/command.ts";
import {
	hasPersistentHost,
	registerNativePersistent,
} from "../shared/persistent-mode/owner.ts";
import { registerPersistentRoleLock } from "./role-lock.ts";
import { supportsPersistent } from "./state.ts";

export function registerPersistentMode(
	pi: ExtensionAPI,
	{ transport, projectContextMessages }: CodexProviderRuntime,
	ownsTransport: (ctx: ExtensionContext) => boolean,
): void {
	const supports = (ctx: ExtensionContext) =>
		supportsPersistent(ctx.model) && ownsTransport(ctx);
	const changed = (ctx: ExtensionContext) => {
		transport.cancelCacheKeepalive();
		if (supports(ctx))
			recordCodexReasoningUpdate(pi, ctx, projectContextMessages(ctx));
	};
	const off = [
		registerNativePersistent(pi, { supports, changed }),
		// With PCC the mode follows any model, so nothing keeps the session on Astra.
		registerPersistentRoleLock(
			pi,
			(ctx) => ownsTransport(ctx) && !hasPersistentHost(pi),
		),
	];
	pi.on("session_shutdown", () => {
		for (const dispose of off) dispose();
	});
	registerPersistentCommand(pi, {
		description:
			"Toggle Persistent mode for GPT-6.3 Astra, set on or off, or start a task",
		owns: () => !hasPersistentHost(pi),
		supports,
		changed,
		async enable(ctx) {
			const astra = ctx.modelRegistry.find("openai-codex", "gpt-6.3-astra");
			if (astra && (await pi.setModel(astra)) && supports(ctx))
				return "Switched to GPT-6.3 Astra";
			ctx.ui.notify(
				"Select GPT-6.3 Astra on OpenAI Codex for Persistent mode, or install Pi Codex Conversion to use it on any model.",
				"warning",
			);
			return undefined;
		},
	});
}
