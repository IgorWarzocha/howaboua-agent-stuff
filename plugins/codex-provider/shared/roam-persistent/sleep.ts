import { int, obj } from "@earendil-works/pi-roam/v1";
import { INPUT_ENTRY, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { InboxDoc, type SubmissionId } from "@earendil-works/pi-roam/v1/worker";
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import {
	MAX_SLEEP_SECONDS,
	SLEEP_DESCRIPTION,
	SLEEP_RANGE_ERROR,
} from "../persistent/sleep-contract.ts";

import { routinePlugin } from "../roam-waits/worker.ts";

export function persistentSleep(
	active: () => boolean,
	listeners: Set<() => void>,
	interruption: (input: SubmissionId | undefined) => void,
) {
	return defineTool({
		name: "sleep",
		description:
			SLEEP_DESCRIPTION + ". Queued replies wait until this turn ends.",
		direct: true,
		scope: "main",
		callers: ["model"],
		replay: "unsafe",
		parameters: obj({ seconds: int({ min: 1, max: MAX_SLEEP_SECONDS }) }),
		// Durable otherwise coerces fractional seconds before execution.
		prepareArguments(input) {
			if (
				!input ||
				typeof input !== "object" ||
				!("seconds" in input) ||
				typeof input.seconds !== "number" ||
				!Number.isInteger(input.seconds) ||
				input.seconds < 1 ||
				input.seconds > MAX_SLEEP_SECONDS
			)
				throw new Error(SLEEP_RANGE_ERROR);
			return { ...input, seconds: input.seconds };
		},
		async execute({ seconds }, api, ctx) {
			if (!active()) throw new Error("Persistent mode is off");
			interruption(undefined);
			const inbox = await api.watchDoc(InboxDoc, api.conversationId, ctx);
			if (!inbox) throw new Error("Conversation unavailable");
			const signal = ctx.abortSignal;
			let timer: ReturnType<typeof setTimeout> | undefined;
			const { promise, resolve } = Promise.withResolvers<void>();
			const abort = () => resolve();
			const retire = () => {
				if (!active()) resolve();
			};
			listeners.add(retire);
			try {
				// Durable places follow-ups only after a final answer. Waking for one
				// would interrupt every subsequent sleep on the same queued message.
				const wakeItems = () =>
					inbox.value.items.filter((item) => item.mode !== "followUp");
				const check = () => {
					if (wakeItems().length) resolve();
				};
				inbox.start(async () => check());
				check();
				retire();
				signal?.addEventListener("abort", abort, { once: true });
				signal?.throwIfAborted();
				timer = setTimeout(resolve, seconds * 1000);
				const closed = await Promise.race([promise, inbox.closed]);
				signal?.throwIfAborted();
				if (closed) throw new Error("Conversation unavailable");
				const items = wakeItems();
				const routine =
					active() &&
					items.length > 0 &&
					items.every((item) => {
						if (item.mode !== "steer" || item.entry?.kind !== INPUT_ENTRY)
							return false;
						const author = inputAuthor(item.entry);
						return author?.kind === "plugin" && author.plugin === routinePlugin;
					});
				if (routine) interruption(items.at(-1)!.id);
				return {
					output: [
						{
							type: "text" as const,
							text: routine
								? "Sleep interrupted by a routine. A request for silence applies only to its result. Continue the original task. Sleep again for pending work, not permission."
								: items.length || !active()
									? "Sleep interrupted"
									: "Timer expired",
						},
					],
					control: { terminate: !active() },
				};
			} finally {
				listeners.delete(retire);
				clearTimeout(timer);
				signal?.removeEventListener("abort", abort);
				await inbox.stop();
			}
		},
	});
}
