import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { readReplyId } from "./shared/reactions.ts";
import { loadReactions } from "./config.js";
import { registerReactionDelivery } from "./delivery.js";
import { reactionRow } from "./reaction-row.js";
import {
	isFinishedReply,
	branchReactions,
	REACTION_ENTRY,
	REPLY_ROW,
} from "./reactions.js";

export default function reactions(pi: ExtensionAPI): void {
	const definitions = loadReactions();
	if (!definitions.length) return;
	const byId = new Map(definitions.map((reaction) => [reaction.id, reaction]));
	let uiContext: ExtensionContext | undefined;
	let cached:
		| {
				manager: ExtensionContext["sessionManager"];
				leaf: string | null;
				value: ReturnType<typeof branchReactions>;
		  }
		| undefined;

	const read = (ctx: ExtensionContext) => {
		const manager = ctx.sessionManager;
		const leaf = manager.getLeafId();
		if (!cached || cached.manager !== manager || cached.leaf !== leaf)
			cached = {
				manager,
				leaf,
				value: branchReactions(manager.getBranch(), byId),
			};
		return cached.value;
	};
	const startReaction = registerReactionDelivery(pi, read);

	const toggle = (
		ctx: ExtensionContext,
		replyId: string,
		reactionId: string,
	) => {
		if (!ctx.isIdle()) {
			ctx.ui.notify("Wait for the turn to finish before reacting", "info");
			return true;
		}
		if (!ctx.sessionManager.getBranch().some((entry) => entry.id === replyId))
			return false;
		const { data, startTurn } = read(ctx).toggle(replyId, reactionId);
		pi.appendEntry(REACTION_ENTRY, data);
		if (startTurn) void startReaction(ctx, replyId);
		return true;
	};

	for (const { id, label, shortcut } of definitions) {
		if (!shortcut) continue;
		pi.registerShortcut(shortcut, {
			description: `React to latest reply: ${label}`,
			handler: (ctx) => {
				const reply = ctx.sessionManager
					.getBranch()
					.findLast(
						(entry) =>
							entry.type === "message" && isFinishedReply(entry.message),
					);
				if (reply) toggle(ctx, reply.id, id);
				else ctx.ui.notify("No finished reply to react to", "info");
			},
		});
	}

	pi.on("session_start", (_event, ctx) => {
		uiContext = ctx.mode === "tui" ? ctx : undefined;
		cached = undefined;
	});
	pi.on("session_shutdown", () => {
		uiContext = undefined;
		cached = undefined;
	});
	pi.on("agent_settled", (event, ctx) => {
		if (ctx.mode !== "tui" || event.aborted) return;
		const branch = ctx.sessionManager.getBranch();
		const entry = branch.findLast((item) => item.type === "message");
		if (
			!entry ||
			entry.type !== "message" ||
			!isFinishedReply(entry.message) ||
			branch.some(
				(item) =>
					item.type === "custom" &&
					item.customType === REPLY_ROW &&
					readReplyId(item.data) === entry.id,
			)
		)
			return;
		pi.appendEntry(REPLY_ROW, { replyId: entry.id });
	});
	pi.registerEntryRenderer(REPLY_ROW, (entry, _options, theme) => {
		const replyId = readReplyId(entry.data);
		if (!replyId) return undefined;
		return reactionRow(
			theme,
			pi.getSettings().outputPad === 0 ? 0 : 1,
			definitions,
			() => (uiContext ? read(uiContext).selected.get(replyId) : undefined),
			(reaction) => (uiContext ? toggle(uiContext, replyId, reaction) : false),
		);
	});
}
