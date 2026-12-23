import { createHash } from "node:crypto";
import type {
	ExtensionAPI,
	ExtensionContext,
	SessionEntry,
	SessionProjection,
} from "@earendil-works/pi-coding-agent";
import { clipTurn, recentTurns, textOf, type Turn } from "./shared/turns.js";

interface NotesProjection {
	identity(ctx: ExtensionContext): { currentWindowId: string } | undefined;
	projectMessages(
		messages: SessionProjection["messages"],
		entries: readonly SessionEntry[],
	): SessionProjection["messages"];
	projectBranch(entries: readonly SessionEntry[]): SessionEntry[];
}

interface ConversationTurn extends Turn {
	key: string;
}

// Native usage entries advance Pi's leaf without changing the conversation.
export function suggestionContextLeaf(
	manager: ExtensionContext["sessionManager"],
) {
	let entry = manager.getLeafEntry();
	while (entry?.type === "usage")
		entry = entry.parentId ? manager.getEntry(entry.parentId) : undefined;
	return entry?.id;
}

export interface ConversationSnapshot {
	window: string;
	turns: ConversationTurn[];
	summary?: string;
	ready: boolean;
}

export function isHumanTui(pi: ExtensionAPI, ctx: ExtensionContext): boolean {
	if (ctx.mode !== "tui") return false;
	let worker = false;
	pi.events.emit("shepherdr:worker-role:v1", {
		sessionManager: ctx.sessionManager,
		reply: (value: boolean) => {
			worker ||= value === true;
		},
	});
	return !worker;
}

export function conversationSnapshot(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
): ConversationSnapshot {
	let owner: NotesProjection | undefined;
	pi.events.emit("pi-notes-compaction:owner:v1", {
		protocol: 1,
		ctx,
		// Projection remains authoritative even when Notes is switched off.
		projection: (value: NotesProjection) => {
			owner = value;
		},
	});
	const branch = ctx.sessionManager.getBranch();
	const projection = ctx.sessionManager.buildSessionProjection();
	// Refresh the owner's identity from this branch before reading it. A Notes
	// window can advance without trimming history or creating a Pi compaction.
	owner?.projectMessages(projection.messages, branch);
	const notesWindow = owner?.identity(ctx)?.currentWindowId;
	const visible = owner ? owner.projectBranch(branch) : branch;
	const ids = new Set(visible.map((entry) => entry.id));
	const entries = projection.entries.filter((entry) =>
		ids.has(entry.sourceEntry.id),
	);
	const messages = entries.flatMap((entry) => entry.messages);
	const latest = messages.findLast((message) => message.role === "assistant");
	const turns: ConversationTurn[] = [];
	for (const entry of entries) {
		for (const [index, message] of entry.messages.entries()) {
			if (message.role !== "user" && message.role !== "assistant") continue;
			if (message.role === "assistant" && message.stopReason !== "stop")
				continue;
			const text = textOf(message.content);
			if (!text.trim()) continue;
			turns.push({
				key: `${entry.sourceEntry.id}:${index}:${createHash("sha256").update(text).digest("hex")}`,
				role: message.role,
				text: clipTurn({ role: message.role, text }),
			});
		}
	}
	const summary = messages.findLast(
		(message) => message.role === "compactionSummary",
	);
	return {
		window: JSON.stringify([
			ctx.sessionManager.getSessionId(),
			notesWindow,
			visible[0]?.id,
			visible.findLast((entry) => entry.type === "compaction")?.id,
		]),
		turns,
		...(summary?.role === "compactionSummary"
			? { summary: summary.summary.slice(0, 3000) }
			: {}),
		ready:
			latest?.role === "assistant" &&
			latest.stopReason === "stop" &&
			latest.content.some(
				(part) => part.type === "text" && !!part.text.trim(),
			) &&
			turns.some((turn) => turn.role === "user"),
	};
}

export function conversationUpdate(
	snapshot: ConversationSnapshot,
	seen: number,
): string {
	const added = snapshot.turns.slice(seen);
	const turns = seen === 0 ? recentTurns(added) : added;
	return `${seen === 0 ? "Conversation" : "New conversation turns (previous suggestions were drafts, not sent messages)"}:\n${JSON.stringify(
		{
			...(seen === 0 && snapshot.summary
				? { earlierSummary: snapshot.summary }
				: {}),
			turns: turns.map(({ role, text }) => ({ role, text })),
		},
	)}`;
}
