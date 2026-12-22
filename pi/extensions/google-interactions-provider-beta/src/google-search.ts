import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { isInteractionsModel } from "./shared/model.ts";
import {
	appendLink,
	emptyLinks,
	type Link,
	type PublishGroundingLinks,
	sourceLimit,
	suggestionLimit,
} from "./shared/grounding.ts";

const sourceWidget = "google-interactions-sources";
const suggestionWidget = "google-interactions-search-suggestions";
export function registerGroundingWidgets(
	pi: ExtensionAPI,
): PublishGroundingLinks {
	let context: ExtensionContext | undefined;
	let displayed = emptyLinks();

	function clearLinks() {
		displayed = emptyLinks();
		context?.ui.setWidget(sourceWidget, undefined);
		context?.ui.setWidget(suggestionWidget, undefined);
	}

	pi.on("session_start", (_event, ctx) => {
		context = ctx.hasUI ? ctx : undefined;
		clearLinks();
	});
	pi.on("model_select", clearLinks);
	pi.on("session_tree", clearLinks);
	pi.on("before_agent_start", clearLinks);
	pi.on("session_shutdown", () => {
		clearLinks();
		context = undefined;
	});
	return (links) => {
		const ui = context?.ui;
		if (!ui || !isInteractionsModel(context?.model)) return;
		if (links.sources.length) {
			for (const link of links.sources)
				appendLink(displayed.sources, link, sourceLimit + 1);
			const title =
				displayed.sources.length > sourceLimit
					? `Sources (first ${sourceLimit})`
					: "Sources";
			ui.setWidget(
				sourceWidget,
				linkLines(title, displayed.sources.slice(0, sourceLimit)),
			);
		}
		if (links.suggestions.length) {
			for (const link of links.suggestions)
				appendLink(displayed.suggestions, link, suggestionLimit);
			ui.setWidget(
				suggestionWidget,
				linkLines("Google Search Suggestions", displayed.suggestions),
			);
		}
	};
}

function linkLines(title: string, links: Link[]) {
	return links.length
		? [
				title,
				...links.map(
					({ url, label }) => `  \x1b]8;;${url}\x1b\\${label}\x1b]8;;\x1b\\`,
				),
			]
		: [];
}
