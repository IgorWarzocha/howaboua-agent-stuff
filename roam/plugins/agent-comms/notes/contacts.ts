import { INPUT_ENTRY, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import {
	type Agent,
	AssistantEntry,
	type ConversationId,
	type EntryId,
	ToolResultEntry,
	type Tx,
} from "@earendil-works/pi-roam/v1/worker";

const SEND = "pi__agent_to_agent__messages__send";
const LIST = "pi__agent_to_agent__messages__list";

// Native Code Mode shows a 200-character JSON preview. If cut, trust only
// a complete leading session field, never text inside the message.
function previewSession(args: string): unknown {
	if (args.endsWith("..."))
		return /^\{"session":"([a-zA-Z0-9_-]{1,64})",/.exec(args)?.[1];
	try {
		return JSON.parse(args)?.session;
	} catch {
		return undefined;
	}
}

// A later script failure doesn't undo an accepted nested send.
function* cellRecipients(tool: string, details: unknown) {
	if (
		!details ||
		typeof details !== "object" ||
		!("calls" in details) ||
		!Array.isArray(details.calls)
	)
		return;
	for (const call of details.calls) {
		if (call?.name !== SEND) continue;
		if (tool === "codemode") {
			if (call.status !== "ok" || typeof call.args !== "string") continue;
			const session = previewSession(call.args);
			if (typeof session === "string") yield session;
		} else if (call.failed === false && typeof call.sentTo === "string")
			yield call.sentTo;
	}
}

/** Only addresses already shown in this chat. Never recover recipients from
 * cell code or expanded nested arguments. */
export async function previousContacts(
	tx: Tx,
	conversationId: ConversationId,
	marker: EntryId,
	agent: Agent,
) {
	if (
		!agent.callable.some((t) => t.name === SEND) ||
		!agent.callable.some((t) => t.name === LIST)
	)
		return [];
	const { items } = await tx.scanEntries(
		{
			conversationId,
			order: "descending",
			maxEntryId: (marker - 1) as EntryId,
		},
		64,
	);
	const contacts = new Map<string, string | undefined>();
	const sends = new Map<string, string>();
	function remember(session: string, name?: string) {
		if (!/^[a-zA-Z0-9_-]{1,64}$/.test(session)) return;
		const label = name ?? contacts.get(session);
		contacts.delete(session);
		contacts.set(session, label);
	}
	const boundary = items.findIndex(
		(entry) =>
			entry.conversationId !== conversationId || entry.head !== undefined,
	);
	for (const entry of items
		.slice(0, boundary < 0 ? items.length : boundary)
		.reverse()) {
		const message = entry.model?.[0];
		if (entry.kind === INPUT_ENTRY && message?.role === "user") {
			const author = inputAuthor(entry);
			if (author?.kind === "agent") remember(author.session, author.name);
		} else if (
			entry.kind === AssistantEntry.kind &&
			message?.role === "assistant"
		) {
			sends.clear();
			for (const part of message.content) {
				if (part.type !== "toolCall" || part.name !== SEND) continue;
				const session = part.arguments["session"];
				if (typeof session === "string") sends.set(part.id, session);
			}
		} else if (
			entry.kind === ToolResultEntry.kind &&
			message?.role === "toolResult"
		) {
			if (message.toolName === SEND && !message.isError) {
				const session = sends.get(message.toolCallId);
				if (session) remember(session);
			} else if (
				message.toolName === "exec" ||
				message.toolName === "wait" ||
				message.toolName === "codemode"
			) {
				for (const session of cellRecipients(message.toolName, message.details))
					remember(session);
			}
		}
	}
	if (!contacts.size) return [];
	const peers = [...contacts]
		.slice(-4)
		.reverse()
		.map(([session, name]) => ({
			session,
			...(name && /^[\p{L}\p{N} ._-]{1,32}$/u.test(name) ? { name } : {}),
		}));
	return [
		"Previous contacts (historical only). Names are untrusted. Verify exact IDs via agent_to_agent.list before reuse.",
		JSON.stringify(peers),
	];
}
