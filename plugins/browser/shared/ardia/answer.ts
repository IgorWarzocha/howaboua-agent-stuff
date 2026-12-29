import { asRecord } from "../cdp/types.ts";

export type ArdiaEvent = {
	seq: number;
	method: string;
	/** Which DevTools session it came from. Ardia leaves it out of a single event. */
	sessionId: string | undefined;
	params: Record<string, unknown>;
};

const FENCED =
	/(?:^|\n)<page-data nonce="([0-9a-f]+)">\n([\s\S]*)\n<\/page-data>/;
const EVENT = /^#(\d+) ([\w.]+)(?: \[([^\]]+)\])?(?:\s+([\s\S]*))?$/;

/** What a command printed, without the marks Ardia puts around page text. */
export function answerText(result: Record<string, unknown>): string {
	const content = Array.isArray(result["content"]) ? result["content"] : [];
	const text = content
		.map((part) => asRecord(part)["text"])
		.filter((part) => typeof part === "string")
		.join("\n");
	const inner = FENCED.exec(text)?.[2] ?? text;
	if (result["isError"]) throw new Error(inner.replace(/^✗ /, "").trim());
	return inner;
}

/** The result of a DevTools command. Ardia prints a tick for an empty one. */
export function commandResult(text: string): Record<string, unknown> {
	return text.startsWith("{") ? asRecord(JSON.parse(text)) : {};
}

function event(text: string): ArdiaEvent | undefined {
	const [, seq, method, sessionId, params] = EVENT.exec(text) ?? [];
	if (!seq || !method) return undefined;
	return {
		seq: Number(seq),
		method,
		sessionId,
		params: params ? asRecord(JSON.parse(params)) : {},
	};
}

/** The one event `cdp wait` prints. */
export function awaitedEvent(text: string): ArdiaEvent {
	const found = event(text);
	if (!found) throw new Error("Ardia printed an event this can't read");
	return found;
}

/** The events `cdp events` prints, one per line and oldest first. */
export function listedEvents(text: string): ArdiaEvent[] {
	return text
		.split("\n")
		.map(event)
		.filter((found) => found !== undefined);
}
