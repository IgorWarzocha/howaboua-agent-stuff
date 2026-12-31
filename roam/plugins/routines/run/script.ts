// What a routine's script gets and gives back, and how it is put into one cell.
import type { FeedCard, FeedLink } from "../contract.ts";

/** How a run ended: nothing to say, a message shown as it is, or something the agent has to look at. */
type Ending =
	| { readonly kind: "quiet" }
	| { readonly kind: "post"; readonly text: string }
	| { readonly kind: "wake"; readonly text: string }
	| {
			readonly kind: "failed";
			readonly error: string;
			readonly outOfScope?: true;
	  };

type PostTarget = "chat" | "feed" | "both";

export type ScriptRun = {
	readonly ending: Ending;
	/** What the script keeps for its next run, as JSON text. Absent: it keeps what it had. */
	readonly memory?: string;
	/** It has nothing left to do and never runs again. */
	readonly done?: boolean;
	/** Text to publish to the Feed. */
	readonly feedText?: string;
	/** Optional interactive card to publish to the Feed. */
	readonly feedCard?: FeedCard;
	/** Optional URL links to attach when publishing to the Feed. */
	readonly feedLinks?: readonly FeedLink[];
	/** Where a script post should go. */
	readonly postTo?: PostTarget;
};

const MARK = "routine-result:";
const TIMEOUT_MS = 5 * 60_000;
const MAX_MEMORY = 64 * 1024;
const MAX_CARD_CODE = 32 * 1024;
const MAX_CARD_TITLE = 120;
const MAX_LINKS = 5;
const MAX_LINK_LABEL = 120;
const MAX_LINK_URL = 2_048;

/** The tool that runs cells: PCC's when it is on, otherwise Roam's own Code Mode. */
export type CellTool = "exec" | "codemode";

/** One cell that calls the script with its memory (and optional event JSON). The line breaks keep a trailing comment in the script harmless. */
export function cellSource(
	tool: CellTool,
	script: string,
	memory: string,
	event?: string,
) {
	const call = `await (async (memory, event) => {\n${script}\n})(${memory}, ${event ?? "null"})`;
	const said = `"${MARK}" + JSON.stringify((${call}) ?? {})`;
	return tool === "exec"
		? `// @exec: {"yield_time_ms": ${TIMEOUT_MS}, "max_output_tokens": 30000}\ntext(${said});`
		: `return ${said};`;
}

function parseCard(
	raw: unknown,
): { ok: true; value: FeedCard | undefined } | { ok: false; error: string } {
	if (raw === undefined || raw === null) return { ok: true, value: undefined };
	if (typeof raw !== "object" || Array.isArray(raw))
		return { ok: false, error: "card must be { code, title? }" };
	const { code, title } = raw as Record<string, unknown>;
	if (typeof code !== "string" || !code.trim())
		return { ok: false, error: "card.code must be non-empty text" };
	if (code.length > MAX_CARD_CODE)
		return { ok: false, error: "card.code is over 32 KB" };
	if (title !== undefined && title !== null) {
		if (typeof title !== "string")
			return { ok: false, error: "card.title must be text" };
		if (title.length > MAX_CARD_TITLE)
			return { ok: false, error: "card.title is over 120 characters" };
	}
	const trimmedTitle = typeof title === "string" ? title.trim() : "";
	return {
		ok: true,
		value: trimmedTitle ? { code, title: trimmedTitle } : { code },
	};
}

function parseLinks(
	raw: unknown,
):
	| { ok: true; value: readonly FeedLink[] | undefined }
	| { ok: false; error: string } {
	if (raw === undefined || raw === null) return { ok: true, value: undefined };
	if (!Array.isArray(raw))
		return { ok: false, error: "links must be an array of { label, url }" };
	if (raw.length > MAX_LINKS)
		return { ok: false, error: `links supports at most ${MAX_LINKS} items` };
	const parsed: FeedLink[] = [];
	for (const item of raw) {
		if (!item || typeof item !== "object" || Array.isArray(item))
			return { ok: false, error: "each link must be { label, url }" };
		const { label, url } = item as Record<string, unknown>;
		if (
			typeof label !== "string" ||
			!label.trim() ||
			label.trim().length > MAX_LINK_LABEL
		)
			return {
				ok: false,
				error: "each link.label must be 1..120 characters",
			};
		if (
			typeof url !== "string" ||
			url.length > MAX_LINK_URL ||
			!/^https?:\/\//i.test(url.trim())
		)
			return { ok: false, error: "each link.url must be an http(s) URL" };
		parsed.push({ label: label.trim(), url: url.trim() });
	}
	return { ok: true, value: parsed.length ? parsed : undefined };
}

export function readRun(output: string, isError: boolean): ScriptRun {
	const failed = (error: string): ScriptRun => ({
		ending: { kind: "failed", error: error.trim().slice(0, 4_000) },
	});
	// Code Mode puts its own report around the error.
	if (isError)
		return failed(
			output
				.replace(/^[\s\S]*?Script error:\n/, "")
				.replace(/\n+No tool calls were made\.\s*$/, "") || "The script failed",
		);
	const at = output.lastIndexOf(MARK);
	if (at === -1) return failed(output || "The script did not finish");
	let result: unknown;
	try {
		result = JSON.parse(output.slice(at + MARK.length));
	} catch {
		return failed("The script returned too much");
	}
	if (typeof result !== "object" || result === null || Array.isArray(result))
		return failed(
			"The script has to return { post, wake, feed, card, links, postTo, memory, done } or nothing",
		);
	const { post, wake, feed, card, links, postTo, memory, done } =
		result as Record<string, unknown>;
	if (
		postTo !== undefined &&
		postTo !== "chat" &&
		postTo !== "feed" &&
		postTo !== "both"
	)
		return failed("postTo has to be chat, feed or both");
	if (
		feed !== undefined &&
		feed !== null &&
		feed !== "" &&
		typeof feed !== "string"
	)
		return failed("feed has to be text");
	const parsedCard = parseCard(card);
	if (!parsedCard.ok) return failed(parsedCard.error);
	const parsedLinks = parseLinks(links);
	if (!parsedLinks.ok) return failed(parsedLinks.error);
	const feedCard = parsedCard.value;
	const feedLinks = parsedLinks.value;
	const hasFeed = typeof feed === "string" && feed !== "";
	const text = memory === undefined ? undefined : JSON.stringify(memory);
	if (text && text.length > MAX_MEMORY)
		return failed("memory is over 64 KB. Keep ids or dates, not whole pages");
	const kept = {
		...(text === undefined ? {} : { memory: text }),
		...(done === true ? { done } : {}),
		...(feedCard ? { feedCard } : {}),
		...(feedLinks ? { feedLinks } : {}),
	};
	if (wake !== undefined && wake !== null && wake !== "") {
		if (typeof wake !== "string") return failed("wake has to be text");
		return {
			ending: { kind: "wake", text: wake },
			...(hasFeed ? { feedText: feed } : {}),
			...(postTo !== undefined ? { postTo } : {}),
			...kept,
		};
	}
	if (post !== undefined && post !== null && post !== "") {
		if (typeof post !== "string") return failed("post has to be text");
		if (hasFeed)
			return {
				ending: { kind: "post", text: post },
				feedText: feed,
				postTo: postTo ?? "both",
				...kept,
			};
		if (postTo === "feed" || postTo === "both" || feedCard)
			return {
				ending: { kind: "post", text: post },
				feedText: post,
				postTo: postTo ?? "both",
				...kept,
			};
		return {
			ending: { kind: "post", text: post },
			...(postTo !== undefined ? { postTo } : {}),
			...kept,
		};
	}
	if (hasFeed)
		return {
			ending: { kind: "post", text: feed },
			feedText: feed,
			postTo: postTo ?? "feed",
			...kept,
		};
	if (feedCard)
		return {
			ending: { kind: "post", text: feedCard.title || "Card" },
			feedText: "",
			postTo: postTo ?? "feed",
			...kept,
		};
	return { ending: { kind: "quiet" }, ...kept };
}
