import type { SessionRequestRow } from "@earendil-works/pi-roam/v1";
import type { VoiceSession } from "./provider.ts";
import type { VoicePromptReport } from "./shared/roam-voice/prompts.ts";

type WaitingEntry = {
	readonly prompt: string;
	readonly source: "voice" | "request";
};

const MAX_ANNOUNCED = 500;

/** Concise non-secret spoken announcement for a native Inbox `SessionRequestRow.type`. */
function spokenPromptForRequestType(type: string): string {
	switch (type) {
		case "howaboua.guardian.approval":
			return "An approval is waiting in Inbox before the active work can continue. Please announce this briefly in your natural voice.";
		case "howaboua.browser.input":
			return "The agent needs your help in a browser tab; check Inbox or the Browser pane. Please announce this briefly in your natural voice.";
		case "howaboua.comms.swarm-need":
			return "A swarm task needs a decision in Inbox before it can continue. Please announce this briefly in your natural voice.";
		case "howaboua.disca.connect":
			return "Disca needs help connecting in Inbox. Please announce this briefly in your natural voice.";
		case "howaboua.ask.questions":
			return "User input is required in Inbox before the active work can continue. Please announce this briefly in your natural voice.";
		default:
			if (type.startsWith("howaboua.bots.")) {
				return "A bot has a request waiting in Inbox. Please announce this briefly in your natural voice.";
			}
			if (type.startsWith("howaboua.mcp.")) {
				return "An MCP server needs sign-in or credentials in Inbox. Please announce this briefly in your natural voice.";
			}
			if (type.startsWith("pi.things.")) {
				return "A settings or permission request is waiting in Inbox. Please announce this briefly in your natural voice.";
			}
			return "A request is waiting in Inbox before the active work can continue. Please announce this briefly in your natural voice.";
	}
}

/** Tells callers that Pi is waiting for them across VoicePrompts and native SessionRequests. */
export function spokenPrompts(options?: { readonly startedAt?: number }) {
	const startedAt = options?.startedAt ?? Date.now();
	const waiting = new Map<string, WaitingEntry>();
	const announced = new Set<string>();
	const calls = new Set<VoiceSession>();
	let onActiveChange: ((active: boolean) => void) | undefined;

	function rememberAnnounced(id: string) {
		if (announced.has(id)) return;
		if (announced.size >= MAX_ANNOUNCED) {
			const oldest = announced.values().next().value;
			if (oldest !== undefined) announced.delete(oldest);
		}
		announced.add(id);
	}

	function announceToCalls(id: string, prompt: string) {
		if (announced.has(id) || calls.size === 0) return;
		rememberAnnounced(id);
		for (const call of calls) call.announce?.(prompt);
	}

	return {
		hasCalls() {
			return calls.size > 0;
		},
		setActiveObserver(observer: ((active: boolean) => void) | undefined) {
			onActiveChange = observer;
		},
		report({ id, active, prompt }: VoicePromptReport) {
			if (!active || !prompt.trim()) {
				waiting.delete(id);
				return;
			}
			const existing = waiting.get(id);
			if (existing?.source === "voice" && existing.prompt === prompt) return;
			waiting.set(id, { prompt, source: "voice" });
			announceToCalls(id, prompt);
		},
		syncRequests(
			rows: readonly SessionRequestRow[],
			syncOptions?: { readonly baseline?: boolean },
		) {
			const baseline = syncOptions?.baseline === true;
			const open = rows.filter(
				(row) => row.status === "open" && row.raisedAt >= startedAt,
			);
			const openIds = new Set<string>(open.map((row) => row.request));
			for (const [id, entry] of waiting) {
				if (entry.source === "request" && !openIds.has(id)) {
					waiting.delete(id);
				}
			}
			for (const row of open) {
				const id = row.request;
				const prompt = spokenPromptForRequestType(row.type);
				if (!waiting.has(id)) {
					waiting.set(id, { prompt, source: "request" });
				}
				if (baseline) {
					rememberAnnounced(id);
				} else {
					announceToCalls(id, prompt);
				}
			}
		},
		join(call: VoiceSession) {
			const wasEmpty = calls.size === 0;
			calls.add(call);
			const latestVoice = [...waiting.entries()]
				.filter(([, entry]) => entry.source === "voice")
				.at(-1);
			if (latestVoice && !announced.has(latestVoice[0])) {
				rememberAnnounced(latestVoice[0]);
				call.announce?.(latestVoice[1].prompt);
			}
			if (wasEmpty) onActiveChange?.(true);
		},
		leave(call: VoiceSession) {
			const removed = calls.delete(call);
			if (removed && calls.size === 0) onActiveChange?.(false);
		},
	};
}
