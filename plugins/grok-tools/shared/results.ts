import { decodeImage, type GeneratedImage } from "./images.ts";
import { isObject } from "./responses.ts";
import { normalizeXaiContextUsage } from "./usage.ts";

const FALLBACK_SEARCH_SOURCES = 10;

type ImageResult<T> = T | { error: string };
type SaveImage<T> = (image: GeneratedImage) => Promise<ImageResult<T>>;

export interface HostedResults<T> {
	images: ImageResult<T>[];
	sources: string[];
}

interface HostedTurn<T> extends HostedRun {
	images: Map<string, ImageResult<T>>;
	saveImage: SaveImage<T>;
	seenSearchCalls: Set<string>;
}

interface HostedRun {
	citations: Set<string>;
	openedUrls: Set<string>;
	searchSources: Set<string>;
}

function emptyTurn<T>(saveImage: SaveImage<T>): HostedTurn<T> {
	return {
		...emptyRun(),
		images: new Map(),
		saveImage,
		seenSearchCalls: new Set(),
	};
}

function emptyRun(): HostedRun {
	return {
		citations: new Set(),
		openedUrls: new Set(),
		searchSources: new Set(),
	};
}

export function sourceUrl(value: unknown): string | undefined {
	if (typeof value !== "string" || !/^https?:\/\//i.test(value)) return;
	if (/\p{Cc}/u.test(value)) return;
	const url = URL.parse(value);
	if (url && !url.username && !url.password) return url.href;
}

function collectSource(value: unknown, sources: Set<string>): void {
	const url = sourceUrl(value);
	if (url) sources.add(url);
}

function collectAnnotation(value: unknown, sources: Set<string>): void {
	if (isObject(value) && value["type"] === "url_citation") {
		collectSource(value["url"], sources);
	}
}

function collectTextPart(value: unknown, sources: Set<string>): void {
	if (
		isObject(value) &&
		value["type"] === "output_text" &&
		Array.isArray(value["annotations"])
	) {
		for (const annotation of value["annotations"])
			collectAnnotation(annotation, sources);
	}
}

function collectWebSearchCall<T>(
	value: Record<string, unknown>,
	turn: HostedTurn<T>,
): void {
	const id = value["id"];
	if (typeof id === "string" && id) {
		if (turn.seenSearchCalls.has(id)) return;
		turn.seenSearchCalls.add(id);
	}
	const action = value["action"];
	if (!isObject(action)) return;
	const actionType = action["type"];
	if (actionType === "open_page" || actionType === "find_in_page") {
		collectSource(action["url"], turn.openedUrls);
		return;
	}
	if (actionType === "search" && Array.isArray(action["sources"])) {
		for (const entry of action["sources"]) {
			if (isObject(entry)) collectSource(entry["url"], turn.searchSources);
			else collectSource(entry, turn.searchSources);
		}
	}
}

async function collectItem<T>(
	value: unknown,
	turn: HostedTurn<T>,
): Promise<void> {
	if (!isObject(value)) return;
	if (value["type"] === "message" && Array.isArray(value["content"])) {
		for (const part of value["content"]) collectTextPart(part, turn.citations);
		return;
	}
	if (value["type"] === "web_search_call") {
		collectWebSearchCall(value, turn);
		return;
	}
	if (value["type"] !== "image_generation_call") return;
	const id = value["id"];
	if (typeof id !== "string" || !id || turn.images.has(id)) return;
	if (value["status"] === "failed") {
		turn.images.set(id, { error: "Grok image generation failed." });
		return;
	}
	if (value["status"] !== "completed") return;
	const image = decodeImage(value["result"]);
	turn.images.set(id, "error" in image ? image : await turn.saveImage(image));
}

async function collectStreamEvent<T>(
	data: Record<string, unknown>,
	turn: HostedTurn<T>,
): Promise<void> {
	switch (data["type"]) {
		case "response.output_text.annotation.added":
			collectAnnotation(data["annotation"], turn.citations);
			break;
		case "response.content_part.done":
			collectTextPart(data["part"], turn.citations);
			break;
		case "response.output_item.done":
			await collectItem(data["item"], turn);
			break;
		case "response.completed":
		case "response.incomplete": {
			const response = data["response"];
			if (!isObject(response)) break;
			if (Array.isArray(response["output"])) {
				for (const item of response["output"]) await collectItem(item, turn);
			}
			if (Array.isArray(response["citations"])) {
				for (const url of response["citations"])
					collectSource(url, turn.citations);
			}
			break;
		}
	}
}

function resolveSources(run: HostedRun): string[] {
	const primary = new Set<string>([...run.citations, ...run.openedUrls]);
	if (primary.size > 0) return [...primary];
	return [...run.searchSources].slice(0, FALLBACK_SEARCH_SOURCES);
}

function mergeSources(target: HostedRun, source: HostedRun): void {
	for (const url of source.citations) target.citations.add(url);
	for (const url of source.openedUrls) target.openedUrls.add(url);
	for (const url of source.searchSources) target.searchSources.add(url);
}

export function createHostedResults<T>(saveImage: SaveImage<T>) {
	let turn: HostedTurn<T> | undefined;
	let run = emptyRun();
	return {
		reset() {
			turn = undefined;
			run = emptyRun();
		},
		startTurn() {
			turn = emptyTurn(saveImage);
		},
		async collect(data: unknown) {
			if (!isObject(data)) return;
			// Normalize cumulative multi-iteration server-tool usage before Pi reads it.
			normalizeXaiContextUsage(data);
			if (!turn) return;
			if (data["type"] === "response.created") {
				// Reset per-response state so retried attempts never bleed partial results.
				turn = emptyTurn(saveImage);
				return;
			}
			await collectStreamEvent(data, turn);
		},
		endTurn(stopReason: string | undefined): HostedResults<T> | undefined {
			const result = turn;
			turn = undefined;
			if (!result) return;
			if (stopReason === "error" || stopReason === "aborted") {
				run = emptyRun();
				return;
			}
			mergeSources(run, result);
			const images = [...result.images.values()];
			if (stopReason === "toolUse" && images.length === 0) return;
			const sources = resolveSources(run);
			run = emptyRun();
			if (!images.length && !sources.length) return;
			return { images, sources };
		},
	};
}
