import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { recordCodexReasoningUpdate } from "../adapter/reasoning-updates.ts";
import type { CodexProviderRuntime } from "../extension/runtime.ts";
import { registerPersistentRoleLock } from "./role-lock.ts";
import { registerPersistentSleep } from "./sleep.ts";
import {
	persistentSelected,
	selectPersistent,
	supportsPersistent,
} from "./state.ts";

const STATUS = "codex-persistent";

export function registerPersistentCommand(
	pi: ExtensionAPI,
	{ transport, projectContextMessages }: CodexProviderRuntime,
	ownsTransport: (ctx: ExtensionContext) => boolean,
): void {
	const refreshSleep = registerPersistentSleep(pi);
	const disposeRoleLock = registerPersistentRoleLock(pi, ownsTransport);
	const supported = (ctx: ExtensionContext) =>
		supportsPersistent(ctx.model) && ownsTransport(ctx);
	const refresh = (ctx: ExtensionContext) => {
		const selected = persistentSelected(ctx);
		const active = selected && supported(ctx);
		refreshSleep(active);
		if (!ctx.hasUI) return;
		ctx.ui.setStatus(
			STATUS,
			selected
				? ctx.ui.theme.fg(
						active ? "accent" : "dim",
						active ? "Persistent" : "Persistent paused",
					)
				: undefined,
		);
	};
	pi.on("session_start", (_, ctx) => refresh(ctx));
	pi.on("model_select", (_, ctx) => refresh(ctx));
	pi.on("session_tree", (_, ctx) => refresh(ctx));
	pi.on("session_shutdown", (_, ctx) => {
		disposeRoleLock();
		if (ctx.hasUI) ctx.ui.setStatus(STATUS, undefined);
	});
	pi.registerCommand("persistent", {
		description:
			"Toggle Persistent mode for GPT-6.3 Astra, set on or off, or start a task",
		getArgumentCompletions: (prefix) =>
			["on", "off"]
				.filter((value) => value.startsWith(prefix.trim().toLowerCase()))
				.map((value) => ({ value, label: value })),
		handler: async (args, ctx) => {
			if (!ctx.isIdle()) {
				ctx.ui.notify(
					"Stop the current turn before changing Persistent mode.",
					"warning",
				);
				return;
			}
			const arg = args.trim();
			const choice = arg.toLowerCase();
			const selected = persistentSelected(ctx);
			const enabled = arg ? choice !== "off" : !selected;
			let switchedToAstra = false;
			if (enabled && !supported(ctx)) {
				const astra = ctx.modelRegistry.find("openai-codex", "gpt-6.3-astra");
				if (!astra || !(await pi.setModel(astra)) || !supported(ctx)) {
					ctx.ui.notify(
						"Select GPT-6.3 Astra on OpenAI Codex for Persistent mode.",
						"warning",
					);
					return;
				}
				switchedToAstra = true;
			}
			if (enabled !== selected) {
				transport.cancelCacheKeepalive();
				selectPersistent(pi, ctx, enabled);
				if (supported(ctx))
					recordCodexReasoningUpdate(pi, ctx, projectContextMessages(ctx));
				refresh(ctx);
			}
			ctx.ui.notify(
				enabled
					? switchedToAstra
						? "Switched to GPT-6.3 Astra · Persistent on"
						: "Persistent on"
					: "Persistent off",
				"info",
			);
			if (arg && choice !== "on" && choice !== "off") pi.sendUserMessage(arg);
		},
	});
}
