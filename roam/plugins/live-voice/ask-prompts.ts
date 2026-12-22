import { plugin } from "@earendil-works/pi-roam/v1";
import type { VoiceSession } from "./provider.ts";

type Report = { id: string; active: boolean; prompt: string };
type Listener = (report: Report) => void;

/** Shared token only, so voice works without Ask. It never carries the question. */
export const VoicePrompts = plugin("howaboua.ask").registry<
	Listener,
	readonly Listener[]
>("realtime-voice-prompt", { version: 1 });

/** Tells callers that Pi is waiting for them. */
export function spokenPrompts() {
	const waiting = new Map<string, string>();
	const calls = new Set<VoiceSession>();
	return {
		report({ id, active, prompt }: Report) {
			if (!active || !prompt.trim()) {
				waiting.delete(id);
				return;
			}
			if (waiting.get(id) === prompt) return;
			waiting.set(id, prompt);
			for (const call of calls) call.announce?.(prompt);
		},
		join(call: VoiceSession) {
			calls.add(call);
			const latest = [...waiting.values()].at(-1);
			if (latest) call.announce?.(latest);
		},
		leave(call: VoiceSession) {
			calls.delete(call);
		},
	};
}
