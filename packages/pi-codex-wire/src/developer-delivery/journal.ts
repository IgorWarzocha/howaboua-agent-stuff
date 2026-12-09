import type {
	ExtensionAPI,
	ExtensionContext,
	SessionStartEvent,
} from "@earendil-works/pi-coding-agent";
import {
	CODEX_DEVELOPER_MESSAGE_TYPE,
	customDeveloperMessageMetadata,
	isCodexDeveloperMessageDetails,
	type CodexDeveloperCustomMessage,
} from "./contract.js";

// Accepted entries are durable even when the session is resumed without its original provider.
export const PENDING_DEVELOPER_MESSAGE_TYPE = "codex-pending-developer-message";

export function restorePendingDeveloperMessages(
	pi: ExtensionAPI,
	event: SessionStartEvent,
	ctx: ExtensionContext,
): void {
	// Pi reloads extensions in place and retains nextTurn. A replacement
	// AgentSession has an empty queue; recover accepted, unconsumed entries.
	const entries = ctx.sessionManager.getBranch();
	const pending: PendingDeveloperRecord[] = [];
	let invalid = 0;
	for (const entry of entries) {
		if (
			entry.type !== "custom" ||
			entry.customType !== PENDING_DEVELOPER_MESSAGE_TYPE
		)
			continue;
		const parsed = readPendingDeveloperMessage(entry.data);
		if (parsed) pending.push(parsed);
		else invalid += 1;
	}
	if (invalid > 0)
		ctx.ui.notify(
			`Ignored ${invalid} malformed pending developer ${invalid === 1 ? "message" : "messages"}.`,
			"warning",
		);
	const delivered = new Set(
		entries.flatMap((entry) =>
			entry.type === "custom_message" ? [developerMessageId(entry)] : [],
		),
	);
	const queued = new Set(
		pending
			.filter((data) => data.queued)
			.map((data) => developerMessageId(data.message)),
	);
	let restored = false;
	for (const data of pending) {
		const id = developerMessageId(data.message);
		if (
			data.sessionId !== ctx.sessionManager.getSessionId() ||
			delivered.has(id) ||
			(event.reason === "reload" && queued.has(id))
		)
			continue;
		pi.sendMessage(data.message, {
			deliverAs: "nextTurn",
			triggerTurn: false,
		});
		delivered.add(id);
		if (!data.queued)
			pi.appendEntry(PENDING_DEVELOPER_MESSAGE_TYPE, {
				...data,
				protocol: 1,
				queued: true,
			});
		restored = true;
	}
	if (restored)
		ctx.ui.notify(
			"Pending developer messages restored. Send a message to continue.",
			"warning",
		);
}

export function developerMessageId(message: {
	customType: string;
	details?: unknown;
}): string | undefined {
	const metadata =
		message.customType === CODEX_DEVELOPER_MESSAGE_TYPE
			? message.details
			: customDeveloperMessageMetadata(message.details);
	return isCodexDeveloperMessageDetails(metadata) ? metadata.id : undefined;
}

interface PendingDeveloperRecord {
	sessionId: string;
	message: CodexDeveloperCustomMessage;
	queued: boolean;
}

function readPendingDeveloperMessage(
	value: unknown,
): PendingDeveloperRecord | undefined {
	if (
		value &&
		typeof value === "object" &&
		"protocol" in value &&
		value.protocol === 1 &&
		"sessionId" in value &&
		typeof value.sessionId === "string" &&
		"message" in value &&
		value.message &&
		typeof value.message === "object"
	) {
		const message = value.message as CodexDeveloperCustomMessage;
		if (
			typeof message.customType === "string" &&
			message.customType.trim() &&
			typeof message.content === "string" &&
			message.content.trim() &&
			typeof message.display === "boolean" &&
			developerMessageId(message)
		)
			return {
				sessionId: value.sessionId,
				message,
				queued: !("queued" in value) || value.queued !== false,
			};
	}
	return undefined;
}
