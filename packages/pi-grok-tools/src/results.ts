import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import {
	getAgentDir,
	type ExtensionAPI,
	type ExtensionContext,
	type Theme,
} from "@earendil-works/pi-coding-agent";
import {
	hyperlink,
	MouseRegion,
	visibleWidth,
	wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { normalizeXaiContextUsage } from "./usage.ts";

const RESULT_MESSAGE = "xai-hosted-results";
const STATUS_KEY = "xai-hosted";
const COMPACT_SOURCES = 5;
const FALLBACK_SEARCH_SOURCES = 10;
const STATUS_QUERY_MAX = 48;

type ImageResult = { path: string } | { error: string };

interface HostedResults {
	images: ImageResult[];
	sources: string[];
}

interface HostedTurn {
	images: Map<string, ImageResult>;
	citations: Set<string>;
	openedUrls: Set<string>;
	searchSources: Set<string>;
	seenSearchCalls: Set<string>;
}

interface HostedRun {
	citations: Set<string>;
	openedUrls: Set<string>;
	searchSources: Set<string>;
}

function emptyTurn(): HostedTurn {
	return {
		images: new Map(),
		citations: new Set(),
		openedUrls: new Set(),
		searchSources: new Set(),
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

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sourceUrl(value: unknown): string | undefined {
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

function detectImageExtension(
	bytes: Buffer,
): "jpg" | "png" | "webp" | undefined {
	if (
		bytes.length >= 5 &&
		bytes[0] === 0xff &&
		bytes[1] === 0xd8 &&
		bytes[2] === 0xff &&
		bytes.at(-2) === 0xff &&
		bytes.at(-1) === 0xd9
	)
		return "jpg";
	if (
		bytes.length >= 8 &&
		bytes[0] === 0x89 &&
		bytes[1] === 0x50 &&
		bytes[2] === 0x4e &&
		bytes[3] === 0x47 &&
		bytes[4] === 0x0d &&
		bytes[5] === 0x0a &&
		bytes[6] === 0x1a &&
		bytes[7] === 0x0a
	)
		return "png";
	if (
		bytes.length >= 12 &&
		bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
		bytes.subarray(8, 12).toString("ascii") === "WEBP"
	)
		return "webp";
	return undefined;
}

// xAI supplies raw base64 image bytes (JPEG by default) in image_generation_call.result.
async function saveImage(result: unknown): Promise<ImageResult> {
	const cleaned = typeof result === "string" ? result.replace(/\s+/g, "") : "";
	if (
		!cleaned ||
		cleaned.length % 4 !== 0 ||
		!/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)
	)
		return { error: "Grok returned invalid image data." };
	const bytes = Buffer.from(cleaned, "base64");
	const extension = detectImageExtension(bytes);
	if (!extension)
		return { error: "Grok did not return a supported image format." };
	const directory = join(getAgentDir(), "xai-hosted-images");
	const path = join(directory, `${randomUUID()}.${extension}`);
	try {
		await mkdir(directory, { recursive: true, mode: 0o700 });
		await writeFile(path, bytes, { flag: "wx", mode: 0o600 });
		return { path };
	} catch {
		return {
			error: "Could not save the Grok image to the Pi image directory.",
		};
	}
}

function compactStatusText(value: string): string {
	const singleLine = value.replace(/[\p{Cc}\s]+/gu, " ").trim();
	return singleLine.length > STATUS_QUERY_MAX
		? `${singleLine.slice(0, STATUS_QUERY_MAX - 1)}…`
		: singleLine;
}

function statusHost(url: string): string {
	return URL.parse(url)?.hostname || compactStatusText(url);
}

function collectWebSearchCall(
	value: Record<string, unknown>,
	turn: HostedTurn,
): string | undefined {
	const id = value["id"];
	if (typeof id === "string" && id) {
		if (turn.seenSearchCalls.has(id)) return undefined;
		turn.seenSearchCalls.add(id);
	}
	const action = value["action"];
	if (!isObject(action)) return undefined;
	const actionType = action["type"];
	if (actionType === "open_page" || actionType === "find_in_page") {
		const url = sourceUrl(action["url"]);
		if (url) {
			turn.openedUrls.add(url);
			return actionType === "open_page"
				? `Grok: opened ${statusHost(url)}`
				: `Grok: searched ${statusHost(url)}`;
		}
		return undefined;
	}
	if (actionType === "search") {
		if (Array.isArray(action["sources"])) {
			for (const entry of action["sources"]) {
				if (isObject(entry)) collectSource(entry["url"], turn.searchSources);
				else collectSource(entry, turn.searchSources);
			}
		}
		const query =
			typeof action["query"] === "string"
				? compactStatusText(action["query"])
				: "";
		return query ? `Grok: searched "${query}"` : undefined;
	}
	return undefined;
}

async function collectItem(
	value: unknown,
	turn: HostedTurn,
	setStatus: (text: string | undefined) => void,
): Promise<void> {
	if (!isObject(value)) return;
	if (value["type"] === "message" && Array.isArray(value["content"])) {
		for (const part of value["content"]) collectTextPart(part, turn.citations);
		return;
	}
	if (value["type"] === "web_search_call") {
		const status = collectWebSearchCall(value, turn);
		if (status) setStatus(status);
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
	turn.images.set(id, await saveImage(value["result"]));
}

async function collectStreamEvent(
	data: Record<string, unknown>,
	turn: HostedTurn,
	setStatus: (text: string | undefined) => void,
): Promise<void> {
	switch (data["type"]) {
		case "response.web_search_call.in_progress":
		case "response.web_search_call.searching": {
			const count = turn.seenSearchCalls.size + 1;
			setStatus(
				count > 1 ? `Grok: searching web (${count})…` : "Grok: searching web…",
			);
			break;
		}
		case "response.image_generation_call.in_progress":
		case "response.image_generation_call.generating":
			setStatus("Grok: generating image…");
			break;
		case "response.output_text.annotation.added":
			collectAnnotation(data["annotation"], turn.citations);
			break;
		case "response.content_part.done":
			collectTextPart(data["part"], turn.citations);
			break;
		case "response.output_item.done":
			await collectItem(data["item"], turn, setStatus);
			break;
		case "response.completed":
		case "response.incomplete": {
			setStatus(undefined);
			const response = data["response"];
			if (!isObject(response)) break;
			if (Array.isArray(response["output"])) {
				for (const item of response["output"])
					await collectItem(item, turn, () => {});
			}
			if (Array.isArray(response["citations"])) {
				for (const url of response["citations"])
					collectSource(url, turn.citations);
			}
			break;
		}
		case "response.failed":
		case "error":
			setStatus(undefined);
			break;
	}
}

function resolveSources(run: HostedRun): string[] {
	const primary = new Set<string>([...run.citations, ...run.openedUrls]);
	if (primary.size > 0) return [...primary];
	return [...run.searchSources].slice(0, FALLBACK_SEARCH_SOURCES);
}

function mergeSources(target: HostedRun, source: HostedTurn): void {
	for (const url of source.citations) target.citations.add(url);
	for (const url of source.openedUrls) target.openedUrls.add(url);
	for (const url of source.searchSources) target.searchSources.add(url);
}

function styledLink(label: string, url: string, theme: Theme): string {
	// Always emit OSC 8 alongside link styling: TuiAltScreen opens OSC 8 links
	// directly regardless of terminal capability detection, and terminals without
	// OSC 8 support still display the full visible URL or path text.
	return hyperlink(theme.fg("mdLink", theme.underline(label)), url);
}

function wrapIndented(text: string, width: number, indent: number): string[] {
	const safeIndent = Math.min(indent, Math.max(0, width - 1));
	const contentWidth = Math.max(1, width - safeIndent);
	const prefix = " ".repeat(safeIndent);
	return wrapTextWithAnsi(text, contentWidth).map((line) => {
		const combined = prefix + line;
		const pad = Math.max(0, width - visibleWidth(combined));
		return combined + " ".repeat(pad);
	});
}

function registerResultsRenderer(pi: ExtensionAPI): void {
	pi.registerMessageRenderer<HostedResults>(
		RESULT_MESSAGE,
		({ details }, { expanded, outputPad }, theme) => {
			if (!details) return;
			const validSources = details.sources
				.map((source) => sourceUrl(source))
				.filter((url): url is string => url !== undefined);
			const hasImages = details.images.some(
				(image) => "error" in image || isAbsolute(image.path),
			);
			if (!hasImages && !validSources.length) return;

			const basePad = outputPad ?? 1;
			const collapsible = validSources.length > COMPACT_SOURCES;
			let isExpanded = expanded;
			let toggleRows = new Set<number>();

			const renderComponent = {
				render(width: number): string[] {
					const lines: string[] = [];
					toggleRows = new Set();
					for (const image of details.images) {
						if ("error" in image) {
							lines.push(
								...wrapIndented(
									theme.fg("warning", image.error),
									width,
									basePad,
								),
							);
						} else if (isAbsolute(image.path)) {
							const label = image.path.replace(/\p{Cc}/gu, "�");
							lines.push(
								...wrapIndented(
									`${theme.fg("accent", "Grok image")} · ${styledLink(label, pathToFileURL(image.path).href, theme)}`,
									width,
									basePad,
								),
							);
						}
					}
					if (validSources.length) {
						const chevron = collapsible ? (isExpanded ? " ▾" : " ▸") : "";
						const headerStart = lines.length;
						lines.push(
							...wrapIndented(
								theme.fg(
									"accent",
									`Grok sources (${validSources.length})${chevron}`,
								),
								width,
								basePad,
							),
						);
						if (collapsible) {
							for (let row = headerStart; row < lines.length; row++)
								toggleRows.add(row);
						}
						const visible = isExpanded
							? validSources
							: validSources.slice(0, COMPACT_SOURCES);
						for (const url of visible) {
							lines.push(
								...wrapIndented(
									styledLink(url, url, theme),
									width,
									basePad + 2,
								),
							);
						}
						if (collapsible && !isExpanded) {
							const remaining = validSources.length - COMPACT_SOURCES;
							const moreStart = lines.length;
							lines.push(
								...wrapIndented(
									theme.fg("dim", `+${remaining} more`),
									width,
									basePad + 2,
								),
							);
							for (let row = moreStart; row < lines.length; row++)
								toggleRows.add(row);
						}
					}
					return lines;
				},
				invalidate() {},
			};

			return new MouseRegion(renderComponent, (event) => {
				if (
					!collapsible ||
					event.type !== "click" ||
					event.button !== "left" ||
					event.shift ||
					event.alt ||
					event.ctrl ||
					!toggleRows.has(event.y)
				)
					return undefined;
				isExpanded = !isExpanded;
				return { handled: true };
			});
		},
	);
}

function resultsText({ images, sources }: HostedResults): string {
	return [
		"Grok hosted results:",
		...images.map((image) =>
			"path" in image
				? `Saved image: ${JSON.stringify(image.path)}`
				: image.error,
		),
		...sources.map((url) => `Source URL: ${url}`),
	].join("\n");
}

export function registerHostedResults(pi: ExtensionAPI): void {
	registerResultsRenderer(pi);
	let turn: HostedTurn | undefined;
	let run = emptyRun();
	let uiContext: ExtensionContext | undefined;

	const setStatus = (text: string | undefined) => {
		if (uiContext?.hasUI) uiContext.ui.setStatus(STATUS_KEY, text);
	};

	const resetAll = (ctx?: ExtensionContext) => {
		setStatus(undefined);
		turn = undefined;
		run = emptyRun();
		if (ctx) uiContext = ctx.hasUI ? ctx : undefined;
	};

	pi.on("session_start", (_event, ctx) => {
		resetAll(ctx);
	});
	pi.on("session_tree", (_event, ctx) => {
		resetAll(ctx);
	});
	pi.on("model_select", (_event, ctx) => {
		resetAll(ctx);
	});
	pi.on("agent_start", (_event, ctx) => {
		resetAll(ctx);
	});
	pi.on("agent_end", (_event, ctx) => {
		resetAll(ctx);
	});
	pi.on("session_shutdown", () => {
		setStatus(undefined);
		turn = undefined;
		run = emptyRun();
		uiContext = undefined;
	});
	pi.on("turn_start", () => {
		turn = emptyTurn();
	});
	pi.on("provider_stream_event", async (event, ctx) => {
		const model = ctx.model;
		if (
			event.provider !== "xai" ||
			event.api !== "openai-responses" ||
			model?.provider !== event.provider ||
			model.api !== event.api ||
			model.id !== event.model ||
			!ctx.modelRegistry.isUsingOAuth(model) ||
			!isObject(event.data)
		)
			return;
		uiContext = ctx.hasUI ? ctx : undefined;
		// Normalize cumulative multi-iteration server-tool usage before Pi reads it.
		normalizeXaiContextUsage(event.data);
		if (!turn) return;
		if (event.data["type"] === "response.created") {
			// Reset per-response state so retried attempts never bleed partial results.
			setStatus(undefined);
			turn = emptyTurn();
			return;
		}
		await collectStreamEvent(event.data, turn, setStatus);
	});
	pi.on("turn_end", ({ entries, message }) => {
		setStatus(undefined);
		const result = turn;
		turn = undefined;
		if (!result) return;
		const stopReason =
			message.role === "assistant" ? message.stopReason : undefined;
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
		const details: HostedResults = {
			images,
			sources,
		};
		return {
			entries: [
				...entries,
				{
					type: "custom_message",
					customType: RESULT_MESSAGE,
					content: resultsText(details),
					display: true,
					details,
				},
			],
		};
	});
}
