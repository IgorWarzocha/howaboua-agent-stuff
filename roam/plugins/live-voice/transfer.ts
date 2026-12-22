import {
	agentTool,
	obj,
	opt,
	SessionId,
	str,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import {
	type ConversationKey,
	conversationKey,
} from "@earendil-works/pi-roam/v1/harness";
import {
	defineTool,
	type SessionSettings,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { type VoiceTransfer, VoiceSettingsKind } from "./contract.ts";

export type Move = (to: Omit<VoiceTransfer, "type" | "id">) => Promise<void>;

/** This session's calls, by conversation. The last one spoke to Pi most recently. */
export function liveCalls() {
	const calls = new Map<ConversationKey, Set<Move>>();
	return {
		current: (conversation: ConversationKey) =>
			[...(calls.get(conversation) ?? [])].at(-1),
		join(conversation: ConversationKey, move: Move) {
			const here = calls.get(conversation) ?? new Set();
			calls.set(conversation, here);
			here.add(move);
			return {
				spoke() {
					if (here.delete(move)) here.add(move);
				},
				leave() {
					here.delete(move);
				},
			};
		},
	};
}

export const TRANSFER_TOOL = agentTool(VoiceSettingsKind.name, "transfer_call");

/** Names a conversation of this session as `transfer_call` takes it. */
function agentName(
	settings: SessionSettings | undefined | null,
	conversation: ConversationKey,
) {
	return (
		(settings?.known && settings.conversations.get(conversation)?.name) ||
		"main"
	);
}

export function transferTool(at: {
	session: SessionId;
	sessionName: () => string;
	settings: () => SessionSettings | undefined | null;
	calls: ReturnType<typeof liveCalls>;
}) {
	return defineTool({
		name: TRANSFER_TOOL,
		description:
			"Passes the person on a voice call, with their microphone, to another session or to an agent in this one. " +
			"Only when they ask. Give one of `session` (a session's id from " +
			`${agentTool(Workspace.name, "workspaces")}) or \`agent\` (a subagent's name, or \`main\`). ` +
			"`note` tells the next agent what they need. Answers once they have moved; if it fails, they are still here " +
			"unless the error says the call ended.",
		parameters: obj({
			session: opt(SessionId),
			agent: opt(str({ min: 1, max: 200 })),
			note: opt(str({ max: 8000 })),
		}),
		structuredOutputSchema: obj({ moved: str() }),
		replay: "unsafe",
		async execute({ session, agent, note }, api, context) {
			context.abortSignal?.throwIfAborted();
			if ((session === undefined) === (agent === undefined))
				throw new Error("Give either `session` or `agent`.");
			const here = conversationKey(api.conversationId);
			const move = at.calls.current(here);
			if (!move) throw new Error("Nobody is on a voice call here.");
			const settings = at.settings();
			if (!settings?.known) throw new Error("This session is not ready.");
			let conversation: ConversationKey | null = null;
			if (agent !== undefined || session === at.session) {
				const name = agent ?? "main";
				conversation =
					name === "main"
						? settings.main
						: ([...settings.conversations].find(
								([, row]) => row.name === name && !row.archived,
							)?.[0] ?? null);
				if (!conversation) throw new Error("No agent here is called " + name);
				if (conversation === here) throw new Error("They are already here.");
			}
			const from = agentName(settings, here);
			const sessionName = at.sessionName() || "another session";
			await move({
				session: session ?? at.session,
				conversation,
				from: {
					session: at.session,
					agent: from,
					name: (from === "main"
						? sessionName
						: from + " in " + sessionName
					).slice(0, 500),
				},
				note: note ?? "",
			});
			const moved = agent ?? "the other session";
			return {
				output: [
					{ type: "text" as const, text: "The caller moved to " + moved + "." },
				],
				structuredOutput: { moved },
			};
		},
	});
}
