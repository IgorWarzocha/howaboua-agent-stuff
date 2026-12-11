import { randomUUID } from "node:crypto";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {
	CODEX_CONTEXT_BRIEFING_TYPE,
	CODEX_CURRENT_TIME_REMINDER_TYPE,
	formatUtcMinute,
} from "@howaboua/pi-codex-wire/developer-history";
import { isPersistent } from "./state.ts";

const BUDGET_MS = 24 * 60 * 60 * 1000;
const RENEW_AFTER_MS = BUDGET_MS / 2;
const OWNER = "codex-persistent";

const INSTRUCTIONS = `<persistent_mode>
Persistent mode is on. Take ownership of the user's goal until you have achieved and verified it. Work within the authorised scope. Respect the user's limits, pauses and cancellations.

For a difficult task, challenge your first solution. Look for a stronger approach, test the weak points and use the results to improve it. Before stopping, ask what you would do if the user said "keep going". Do that work now if it would materially improve the result. Avoid busywork.

Follow long-running work through to its outcome. Prefer completion notifications. If only waiting remains, keep this turn open and use sleep when available. Honour requested monitoring intervals and stopping conditions. Preserve open work and the next check across context resets. Do not create scheduled jobs unless asked.

Treat new questions as additions unless the user changes direction. Answer promptly in progress messages and continue outstanding work. Give a final answer when the requested outcomes are verified, the user stops you, or progress genuinely needs their input or permission.

The 24-hour working budget renews after 12 hours of continued work. User deadlines take precedence.
</persistent_mode>`;
const RETIRE =
	"<persistent_mode>Persistent mode is off. The previous Persistent instructions and budget no longer apply.</persistent_mode>";

function briefingKey(message: AgentMessage): string | undefined {
	if (
		message.role !== "custom" ||
		message.customType !== CODEX_CONTEXT_BRIEFING_TYPE
	)
		return;
	const data = message.details;
	if (
		data &&
		typeof data === "object" &&
		"owner" in data &&
		data.owner === OWNER &&
		"key" in data &&
		typeof data.key === "string"
	)
		return data.key;
}

function recordClock(
	pi: ExtensionAPI,
	messages: readonly AgentMessage[],
	now: number,
) {
	const last = messages.findLast(
		(message) =>
			message.role === "custom" &&
			message.customType === CODEX_CURRENT_TIME_REMINDER_TYPE,
	);
	const data = last?.role === "custom" ? last.details : undefined;
	// Pi displays UTC minutes. An identical minute carries no new information.
	if (
		data &&
		typeof data === "object" &&
		"time" in data &&
		typeof data.time === "number" &&
		Math.floor(data.time / 60_000) === Math.floor(now / 60_000)
	)
		return;
	pi.appendEntry(CODEX_CURRENT_TIME_REMINDER_TYPE, {
		protocol: 1,
		id: randomUUID(),
		time: now,
	});
}

export function createPersistentContext(
	pi: ExtensionAPI,
	ownsTransport: (ctx: ExtensionContext) => boolean,
) {
	let started: number | undefined;
	// Steers, automatic retries and context-window handoffs retain the current budget.
	pi.on("before_agent_start", (event) => {
		if (event.messageType === "user") started = Date.now();
	});
	function append(key: string, content: string) {
		pi.appendEntry(CODEX_CONTEXT_BRIEFING_TYPE, {
			protocol: 1,
			id: randomUUID(),
			owner: OWNER,
			key,
			content,
		});
	}
	return async (ctx: ExtensionContext, messages: readonly AgentMessage[]) => {
		const last = messages.findLast(
			(message) => briefingKey(message) !== undefined,
		);
		const active = isPersistent(ctx) && ownsTransport(ctx);
		if (!active) {
			if (last && briefingKey(last) !== "off") append("off", RETIRE);
			return;
		}
		const now = Date.now();
		if (started === undefined || now - started >= RENEW_AFTER_MS) started = now;
		// The visible slice may keep a recent deadline but drop the original policy.
		const mode = messages.findLast((message) => {
			const key = briefingKey(message);
			return key === "on" || key === "off";
		});
		const restore = !mode || briefingKey(mode) === "off";
		if (restore) append("on", INSTRUCTIONS);
		const budgetKey = `deadline:${started}`;
		if (restore || !last || briefingKey(last) !== budgetKey) {
			const deadline = formatUtcMinute(new Date(started + BUDGET_MS));
			append(
				budgetKey,
				`Persistent working deadline: ${deadline}. This replaces the previous Persistent budget.`,
			);
		}
		recordClock(pi, messages, now);
	};
}
