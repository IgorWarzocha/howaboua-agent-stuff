import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";

export function projectNotesContext(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	messages: AgentMessage[],
): AgentMessage[] {
	const request: {
		project?: (
			ctx: ExtensionContext,
			messages: AgentMessage[],
		) => AgentMessage[];
	} = {};
	pi.events.emit("pi-notes-compaction:context:v1", request);
	return request.project?.(ctx, messages) ?? messages;
}

export const CODEX_CONTEXT_BRIEFING_TYPE = "codex-context-briefing";
const BRIEFING_CHANNEL = "@howaboua/pi-codex-conversion/context-briefings/v1";

/** Persist with pi.appendEntry(CODEX_CONTEXT_BRIEFING_TYPE, briefing). IDs and content are immutable. */
export interface CodexContextBriefing {
	protocol: 1;
	id: string;
	owner: string;
	key: string;
	content: string;
}

export type CodexContextBriefingHandler = (
	ctx: ExtensionContext,
	windowId: string | undefined,
	messages?: readonly AgentMessage[],
) => Promise<void>;
type Request =
	| { protocol: 1; action: "available"; available?: boolean }
	| {
			protocol: 1;
			action: "record";
			ctx: ExtensionContext;
			windowId: string | undefined;
			messages?: readonly AgentMessage[] | undefined;
			pending: Promise<void>[];
	  };

/** Callbacks receive selected context at inference admission, before projecting their new entries. */
export function registerCodexContextBriefing(
	pi: ExtensionAPI,
	handler: CodexContextBriefingHandler,
): () => void {
	return pi.events.on(BRIEFING_CHANNEL, (value) => {
		const request = value as Request;
		if (request?.protocol === 1 && request.action === "record")
			request.pending.push(
				handler(request.ctx, request.windowId, request.messages),
			);
	});
}

export function hasCodexContextBriefingHost(pi: ExtensionAPI): boolean {
	const request: Request = { protocol: 1, action: "available" };
	pi.events.emit(BRIEFING_CHANNEL, request);
	return request.available === true;
}

export function registerCodexContextBriefingHost(pi: ExtensionAPI): () => void {
	return pi.events.on(BRIEFING_CHANNEL, (value) => {
		const request = value as Request;
		if (request?.protocol === 1 && request.action === "available")
			request.available = true;
	});
}

export async function recordCodexContextBriefings(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	windowId: string | undefined,
	messages?: readonly AgentMessage[],
): Promise<void> {
	const request: Request = {
		protocol: 1,
		action: "record",
		ctx,
		windowId,
		messages,
		pending: [],
	};
	pi.events.emit(BRIEFING_CHANNEL, request);
	await Promise.all(request.pending);
}

const DEVELOPER_MESSAGES = "pi-codex-provider:developer-messages:v1";
const CONTEXT_HOST = "pi-codex-conversion:context-host:v1";

type PrepareDeveloperMessages = (
	messages: readonly AgentMessage[],
	ctx: ExtensionContext,
) => AgentMessage[];

export function getDeveloperMessagePreparation(
	pi: ExtensionAPI,
	model: ExtensionContext["model"],
): PrepareDeveloperMessages | undefined {
	if (!model) return undefined;
	const request: PreparationRequest = { protocol: 1, model };
	pi.events.emit(DEVELOPER_MESSAGES, request);
	return request.available === true ? request.prepare : undefined;
}

interface PreparationRequest {
	protocol: 1;
	model: ExtensionContext["model"];
	available?: boolean;
	prepare?: PrepareDeveloperMessages;
}

export function registerDeveloperMessagePreparation(
	pi: ExtensionAPI,
	supports: (model: ExtensionContext["model"]) => boolean,
	prepare: PrepareDeveloperMessages,
): () => void {
	return pi.events.on(DEVELOPER_MESSAGES, (value) => {
		if (!value || typeof value !== "object" || !("model" in value)) return;
		const request = value as PreparationRequest;
		if (request.protocol !== 1 || !supports(request.model)) return;
		request.available = true;
		request.prepare = prepare;
	});
}

export function registerToolkitContextHost(pi: ExtensionAPI): () => void {
	return pi.events.on(CONTEXT_HOST, (value) => {
		const request = value as
			| { protocol?: unknown; available?: boolean }
			| undefined;
		if (request?.protocol === 1) request.available = true;
	});
}

export function hasToolkitTurnHost(pi: ExtensionAPI): boolean {
	const host = { protocol: 1, available: false };
	pi.events.emit(CONTEXT_HOST, host);
	return host.available;
}

export function registerProviderContextBriefingHost(
	pi: ExtensionAPI,
	record?: (
		ctx: ExtensionContext,
		messages: readonly AgentMessage[],
	) => Promise<void>,
): () => void {
	return pi.events.on(BRIEFING_CHANNEL, (value) => {
		const request = value as Request | undefined;
		if (request?.protocol !== 1) return;
		if (request.action === "available" && !hasToolkitTurnHost(pi))
			request.available = true;
		// Record before the toolkit checks whether a current-time reminder is due.
		if (record && request.action === "record" && request.messages)
			request.pending.push(record(request.ctx, request.messages));
	});
}
