import { persistedCustomTypes } from "../adapter/replay/request-provenance.ts";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { resolveProviderPolicy } from "../adapter/provider-policy.ts";
import { createPersistentContext } from "../persistent/context.ts";
import {
	flushCodexReasoningUpdates,
	recordCodexReasoningUpdate,
	supportsCodexReasoningUpdates,
} from "../adapter/reasoning-updates.ts";
import {
	recordProviderContextBriefings,
	registerProviderContextBriefingHost,
} from "./context-briefings.ts";
import type { CodexProviderRuntime } from "./runtime.ts";

export function hasToolkitTurnHost(pi: ExtensionAPI): boolean {
	const host = { protocol: 1, available: false };
	pi.events.emit("pi-codex-conversion:context-host:v1", host);
	return host.available;
}

export function registerDeveloperContextHooks(
	pi: ExtensionAPI,
	{ state, projectContextMessages }: CodexProviderRuntime,
	ownsTransport: (ctx: ExtensionContext) => boolean,
	ownsRequestSerialization: (ctx: ExtensionContext) => boolean,
): () => void {
	const supportsDeveloperMessages = (model: ExtensionContext["model"]) =>
		resolveProviderPolicy({ model }, state.config).developerMessages;
	const prepare = (
		messages: readonly AgentMessage[],
		ctx: ExtensionContext,
		projected?: { leafId: string | null },
	) => {
		try {
			flushCodexReasoningUpdates(pi, ctx);
			const nextMessages =
				projected && ctx.sessionManager.getLeafId() === projected.leafId
					? [...messages]
					: projectContextMessages(ctx, messages);
			return state.developerMessages.prepare(
				nextMessages,
				supportsDeveloperMessages(ctx.model),
				ctx.model,
				ownsRequestSerialization(ctx)
					? persistedCustomTypes(ctx.sessionManager.getBranch())
					: undefined,
			);
		} catch (error) {
			ctx.abort();
			throw error;
		}
	};
	// When the toolkit is present, use its context hook after its chronological
	// notices are ready. Otherwise we own the normal Pi context hook directly.
	const off = pi.events.on(
		"pi-codex-provider:developer-messages:v1",
		(value) => {
			if (
				!value ||
				typeof value !== "object" ||
				!("protocol" in value) ||
				value.protocol !== 1 ||
				!("model" in value)
			)
				return;
			const request = value as {
				model: ExtensionContext["model"];
				available?: boolean;
				prepare?: typeof prepare;
			};
			if (supportsDeveloperMessages(request.model)) {
				request.available = true;
				request.prepare = (messages, ctx) => prepare(messages, ctx);
			}
		},
	);
	const stopBriefings = registerProviderContextBriefingHost(
		pi,
		() => hasToolkitTurnHost(pi),
		createPersistentContext(pi, ownsTransport),
	);
	pi.on("context_with_system", async (event, ctx) => {
		if (hasToolkitTurnHost(pi)) return undefined;
		const leafBefore = ctx.sessionManager.getLeafId();
		let messages: AgentMessage[];
		try {
			messages = projectContextMessages(ctx, event.messages);
			await recordProviderContextBriefings(pi, ctx, messages);
		} catch (error) {
			ctx.abort();
			throw error;
		}
		return { messages: prepare(messages, ctx, { leafId: leafBefore }) };
	});
	const record = (
		ctx: ExtensionContext,
		previousLevel?: ReturnType<ExtensionAPI["getThinkingLevel"]>,
	) => {
		if (supportsCodexReasoningUpdates(ctx.model))
			recordCodexReasoningUpdate(
				pi,
				ctx,
				projectContextMessages(ctx),
				previousLevel,
			);
	};
	pi.on("thinking_level_select", (event, ctx) =>
		record(ctx, event.previousLevel),
	);
	return () => {
		off();
		stopBriefings();
	};
}
