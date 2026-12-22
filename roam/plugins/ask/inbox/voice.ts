import type { VoicePromptListener } from "../contract.ts";
import { voicePrompt } from "../shared/tool-copy.ts";
import type { waitForAnswer } from "./delivery.ts";

// A Durable wait can wake and park again. Only its first park starts speech.
export function voiceAnnouncements(
	listeners: () => readonly VoicePromptListener[],
) {
	const active = new Map<string, string>();
	function emit(id: string, prompt: string, on: boolean) {
		for (const listener of listeners()) {
			// A voice service must never delay or reject the Inbox receipt.
			void Promise.resolve()
				.then(() => listener({ id, prompt, active: on }))
				.catch(() => {
					console.warn("Ask voice announcement failed");
				});
		}
	}
	function clear(id: unknown) {
		if (typeof id !== "string") return;
		const prompt = active.get(id);
		if (!prompt) return;
		active.delete(id);
		emit(id, prompt, false);
	}
	return {
		clear,
		async wait(
			checkpoint: unknown,
			handoff: boolean,
			run: () => ReturnType<typeof waitForAnswer>,
		) {
			let parked = false;
			try {
				const result = await run();
				if ("checkpoint" in result) {
					parked = true;
					if (checkpoint === undefined && listeners().length) {
						const id = result.checkpoint;
						const prompt = voicePrompt(handoff);
						active.set(id, prompt);
						emit(id, prompt, true);
					}
				}
				return result;
			} finally {
				if (!parked) clear(checkpoint);
			}
		},
	};
}
