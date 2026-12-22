import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import {
	getAgentDir,
	type ExtensionAPI,
	type Theme,
} from "@earendil-works/pi-coding-agent";
import {
	hyperlink,
	MouseRegion,
	visibleWidth,
	wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import type { GeneratedImage } from "./shared/images.ts";
import {
	createHostedResults,
	type HostedResults,
	sourceUrl,
} from "./shared/results.ts";

const RESULT_MESSAGE = "xai-hosted-results";
type SavedImage = { path: string };

async function saveImage({
	bytes,
	extension,
}: GeneratedImage): Promise<SavedImage | { error: string }> {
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
	pi.registerMessageRenderer<HostedResults<SavedImage>>(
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
						const chevron = isExpanded ? " ▾" : " ▸";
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
						for (let row = headerStart; row < lines.length; row++)
							toggleRows.add(row);
						if (isExpanded) {
							for (const url of validSources) {
								lines.push(
									...wrapIndented(
										styledLink(url, url, theme),
										width,
										basePad + 2,
									),
								);
							}
						}
					}
					return lines;
				},
				invalidate() {},
			};

			return new MouseRegion(renderComponent, (event) => {
				if (
					!validSources.length ||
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

function resultsText({ images, sources }: HostedResults<SavedImage>): string {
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
	const results = createHostedResults<SavedImage>(saveImage);
	pi.on("session_start", results.reset);
	pi.on("session_tree", results.reset);
	pi.on("model_select", results.reset);
	pi.on("agent_start", results.reset);
	pi.on("agent_end", results.reset);
	pi.on("session_shutdown", results.reset);
	pi.on("turn_start", results.startTurn);
	pi.on("provider_stream_event", async (event, ctx) => {
		const model = ctx.model;
		if (
			event.provider !== "xai" ||
			event.api !== "openai-responses" ||
			model?.provider !== event.provider ||
			model.api !== event.api ||
			model.id !== event.model ||
			!ctx.modelRegistry.isUsingOAuth(model)
		)
			return;
		await results.collect(event.data);
	});
	pi.on("turn_end", ({ entries, message }) => {
		const details = results.endTurn(
			message.role === "assistant" ? message.stopReason : undefined,
		);
		if (!details) return;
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
