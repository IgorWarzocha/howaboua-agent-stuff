import { type Context } from "@earendil-works/pi-roam/v1";
import {
	type EntryId,
	type Harness,
	type HookApi,
	type Message,
	defineDoc,
	LiveDoc,
} from "@earendil-works/pi-roam/v1/worker";
import { openaiResponsesPlugin } from "./plugin.ts";

const BUDGET_MS = 24 * 60 * 60 * 1000;
const RENEW_AFTER_MS = BUDGET_MS / 2;

const INSTRUCTIONS = `<persistent_mode>
Persistent mode is on. Take ownership of the user's goal until you have achieved and verified it. Work within the authorised scope. Respect the user's limits, pauses and cancellations.

For a difficult task, challenge your first solution. Look for a stronger approach, test the weak points and use the results to improve it. Before stopping, ask what you would do if the user said "keep going". Do that work now if it would materially improve the result. Avoid busywork.

Follow long-running work through to its outcome. Prefer completion notifications. If only waiting remains, keep this turn open and use sleep when available. Honour requested monitoring intervals and stopping conditions. Preserve open work and the next check across context resets. Do not create scheduled jobs unless asked.

Treat new questions as additions unless the user changes direction. Answer promptly in progress messages and continue outstanding work. Give a final answer when the requested outcomes are verified, the user stops you, or progress genuinely needs their input or permission.

The 24-hour working budget renews after 12 hours of continued work. User deadlines take precedence.
</persistent_mode>`;
const RETIRE =
	"<persistent_mode>Persistent mode is off. The previous Persistent instructions and budget no longer apply.</persistent_mode>";

export const PersistentDoc = defineDoc<{
	enabled: boolean;
	first?: EntryId;
	started?: number;
}>({
	kind: openaiResponsesPlugin.id("persistent"),
	version: 1,
	scope: "session",
	initial: () => ({ enabled: false }),
	checkpointWhen: () => true,
});
const Reminder = openaiResponsesPlugin.entry<{ time: number }>(
	"persistent-reminder",
);
const minute = (time: number) =>
	new Date(time).toISOString().slice(0, 16) + "Z";

export async function persistentMessages(
	durable: Harness,
	api: HookApi,
	ctx: Context,
	messages: readonly Message[],
	supported: boolean,
) {
	const now = api.now();
	const last = messages.findLast(
		(m) =>
			m.role === "system" &&
			typeof m.content === "string" &&
			m.content.startsWith("<persistent_mode>"),
	);
	const wasActive = !!last && last.content !== RETIRE;
	const pieces: string[] = [];
	const addition = await durable.commit(async (tx) => {
		const state = await tx.doc(PersistentDoc);
		if (!state.enabled || !supported) {
			if (!wasActive) return;
			pieces.push(RETIRE);
		} else {
			const first = (await tx.doc(LiveDoc, api.conversationId)).run?.first;
			if (
				state.started === undefined ||
				now - state.started >= RENEW_AFTER_MS ||
				(first && first !== state.first)
			) {
				state.started = now;
				if (first) state.first = first;
			}
			if (!wasActive) pieces.push(INSTRUCTIONS);
			const deadline =
				"Persistent working deadline: " +
				minute(state.started + BUDGET_MS) +
				". This replaces the previous Persistent budget.";
			const clock = "Current UTC time: " + minute(now) + ".";
			const latest = (prefix: string) => {
				const found = messages.findLast(
					(m) =>
						m.role === "system" &&
						typeof m.content === "string" &&
						m.content.includes(prefix),
				);
				return typeof found?.content === "string" ? found.content : "";
			};
			if (
				!wasActive ||
				!latest("Persistent working deadline:").includes(deadline)
			)
				pieces.push(deadline);
			if (!latest("Current UTC time:").includes(clock)) pieces.push(clock);
		}
		if (!pieces.length) return;
		const message = {
			role: "system" as const,
			content: pieces.join("\n\n"),
			timestamp: now,
		};
		await tx.appendEntry(Reminder, api.conversationId, {
			data: { time: now },
			model: [message],
		});
		return message;
	}, ctx);
	if (addition) return { messages: [...messages, addition] };
}

export function persistentEffort(payload: unknown) {
	if (
		!payload ||
		typeof payload !== "object" ||
		!("input" in payload) ||
		!Array.isArray(payload.input)
	)
		return payload;
	const reasoning =
		"reasoning" in payload && typeof payload.reasoning === "object"
			? payload.reasoning
			: {};
	if (payload.input.some((item) => item?.type === "configuration_update"))
		return {
			...payload,
			input: [
				...payload.input,
				{ type: "configuration_update", reasoning: { effort: "disabled" } },
			],
		};
	return { ...payload, reasoning: { ...reasoning, effort: "disabled" } };
}
