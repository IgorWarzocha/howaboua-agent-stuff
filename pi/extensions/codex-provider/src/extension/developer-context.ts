import { supportsCodexReasoningUpdates } from "../shared/transport/model-identity.ts";
import { persistedCustomTypes } from "../shared/transport/request-provenance.ts";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { resolveProviderPolicy } from "../adapter/provider-policy.ts";
import { createPersistentContext } from "../shared/persistent-mode/context.ts";
import { hasPersistentHost } from "../shared/persistent-mode/owner.ts";
import { supportsPersistent } from "../persistent/state.ts";
import {
	flushCodexReasoningUpdates,
	recordCodexReasoningUpdate,
} from "../adapter/reasoning-updates.ts";
import {
	hasToolkitTurnHost,
	projectNotesContext,
	recordCodexContextBriefings,
	registerDeveloperMessagePreparation,
	registerProviderContextBriefingHost,
} from "@howaboua/pi-codex-wire/developer-context";
import type { CodexProviderRuntime } from "./runtime.ts";

export { hasToolkitTurnHost };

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
	const off = registerDeveloperMessagePreparation(
		pi,
		supportsDeveloperMessages,
		(messages, ctx) => prepare(messages, ctx),
	);
	const stopBriefings = registerProviderContextBriefingHost(
		pi,
		createPersistentContext(pi, (ctx) =>
			hasPersistentHost(pi)
				? undefined
				: supportsPersistent(ctx.model) && ownsTransport(ctx),
		),
	);
	pi.on("context_with_system", async (event, ctx) => {
		if (hasToolkitTurnHost(pi)) return undefined;
		const leafBefore = ctx.sessionManager.getLeafId();
		let messages: AgentMessage[];
		try {
			const selected = projectNotesContext(pi, ctx, event.messages);
			messages = projectContextMessages(ctx, selected);
			await recordCodexContextBriefings(pi, ctx, undefined, messages);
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
