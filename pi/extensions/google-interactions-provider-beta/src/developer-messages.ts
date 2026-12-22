import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { SystemMessage } from "@earendil-works/pi-ai";
import {
	buildSessionContext,
	type ExtensionAPI,
	type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {
	CODEX_DEVELOPER_MESSAGE_TYPE,
	customDeveloperMessageMetadata,
	isCodexDeveloperMessageDetails,
	registerDeveloperMessageHost,
} from "@howaboua/pi-codex-wire/developer-delivery";
import {
	isChronologicalDeveloperEntryType,
	projectDeveloperHistory,
} from "@howaboua/pi-codex-wire/developer-history";
import { supportsMidConvoSystemMessages } from "./shared/model.ts";

import {
	hasToolkitTurnHost,
	projectNotesContext,
	recordCodexContextBriefings,
	registerDeveloperMessagePreparation,
	registerProviderContextBriefingHost,
} from "@howaboua/pi-codex-wire/developer-context";

const CODEX_REMOTE_DELIVERY_TYPE = "codex-remote-delivery";
const CODEX_REASONING_UPDATE_TYPE = "codex-reasoning-update";

function extractTextContent(
	content: Extract<AgentMessage, { role: "custom" }>["content"],
): string | undefined {
	if (typeof content === "string") return content.trim() ? content : undefined;
	if (!Array.isArray(content) || content.length === 0) return undefined;
	const parts: string[] = [];
	for (const block of content) {
		if (block.type !== "text") return undefined;
		if (block.text) parts.push(block.text);
	}
	const joined = parts.join("\n");
	return joined.trim() ? joined : undefined;
}

/** Promote toolkit/chronological developer custom messages to native Pi system messages. */
function promoteDeveloperMessages(
	messages: readonly AgentMessage[],
): AgentMessage[] {
	const result: AgentMessage[] = [];
	for (const message of messages) {
		if (message.role !== "custom") {
			result.push(message);
			continue;
		}
		const customMetadata = customDeveloperMessageMetadata(message.details);
		if (
			message.customType === CODEX_REMOTE_DELIVERY_TYPE ||
			(message.customType === CODEX_REASONING_UPDATE_TYPE &&
				customMetadata === undefined)
		)
			continue;
		const isDeveloper =
			customMetadata !== undefined ||
			message.customType === CODEX_DEVELOPER_MESSAGE_TYPE ||
			isChronologicalDeveloperEntryType(message.customType);
		if (!isDeveloper) {
			result.push(message);
			continue;
		}
		const details = customMetadata ?? message.details;
		const text = extractTextContent(message.content);
		if (!text || !isCodexDeveloperMessageDetails(details)) {
			result.push(message);
			continue;
		}
		const system: SystemMessage = {
			role: "system",
			content: text,
			timestamp: message.timestamp,
		};
		result.push(system);
	}
	return result;
}

function projectContextMessages(
	ctx: ExtensionContext,
	messages: readonly AgentMessage[],
): AgentMessage[] {
	return projectDeveloperHistory(
		ctx.sessionManager.getEntries(),
		{ buildSessionContext },
		messages,
		ctx.sessionManager.getLeafId(),
	);
}

export function registerGoogleDeveloperMessages(pi: ExtensionAPI): void {
	const stopHost = registerDeveloperMessageHost(pi, {
		kind: "provider",
		isActive: (ctx) => supportsMidConvoSystemMessages(ctx.model),
	});
	const stopProviderPrepare = registerDeveloperMessagePreparation(
		pi,
		supportsMidConvoSystemMessages,
		promoteDeveloperMessages,
	);
	const stopBriefings = registerProviderContextBriefingHost(pi);
	pi.on("context_with_system", async (event, ctx) => {
		if (hasToolkitTurnHost(pi) || !supportsMidConvoSystemMessages(ctx.model))
			return undefined;
		try {
			const selected = projectNotesContext(pi, ctx, event.messages);
			const leafBefore = ctx.sessionManager.getLeafId();
			let messages = projectContextMessages(ctx, selected);
			await recordCodexContextBriefings(pi, ctx, undefined, messages);
			if (ctx.sessionManager.getLeafId() !== leafBefore)
				messages = projectContextMessages(ctx, selected);
			return { messages: promoteDeveloperMessages(messages) };
		} catch (error) {
			ctx.abort();
			throw error;
		}
	});
	pi.on("session_shutdown", () => {
		stopHost();
		stopProviderPrepare();
		stopBriefings();
	});
}
