import { agentTool, type FacetSelf } from "@earendil-works/pi-roam/v1";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import {
	type ToolCall,
	toolCard,
	type CardCall,
	type Label,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { WebSettingsKind } from "../contract.ts";
import { messages } from "../messages.ts";
import { sources } from "./links.ts";
import { activity } from "./activity.ts";
import styles from "./sources.module.css";

function links(call: ToolCall) {
	if (call.status !== "done") return [];
	if (call.subject) return sources(call.subject["sources"]);
	const data = call.details;
	const web =
		data && typeof data === "object" && !Array.isArray(data)
			? data["webRun"]
			: undefined;
	return sources(
		web && typeof web === "object" && !Array.isArray(web)
			? web["search_results"]
			: undefined,
	);
}

function label(call: CardCall, running: boolean): Label {
	const summary =
		call.args.kind === "object" ? activity(call.args.value) : call.subject;
	const command = summary?.["command"];
	const target = summary?.["target"];
	const count = summary?.["count"];
	let verb;
	switch (command) {
		case "search_query":
			verb = messages.message(running ? "searching" : "searched");
			break;
		case "image_query":
			verb = messages.message(running ? "searchingImages" : "searchedImages");
			break;
		case "open":
		case "click":
			verb = messages.message(running ? "opening" : "opened");
			break;
		case "find":
			verb = messages.message(running ? "searchingFor" : "searchedFor");
			break;
		default:
			verb = messages.message(running ? "browsing" : "browsed");
	}
	return {
		kind: "search",
		verb,
		...(typeof target === "string" && target ? { object: target } : {}),
		...(typeof count === "number" && count > 1
			? {
					extra:
						command === "mixed"
							? messages.message("actions", count)
							: messages.message("more", count - 1),
				}
			: {}),
	};
}

export function registerCards(self: FacetSelf) {
	toolCard(self, agentTool(WebSettingsKind.name, "run"), {
		describe: (call) => label(call, false),
		running: (call) => label(call, true),
		hasResult: (call) => links(call).length > 0,
		result: WebSources,
	});
}

function WebSources({ call }: { call: ToolCall }) {
	const { t } = useMessages(messages);
	const items = links(call);
	if (!items.length) return null;
	const domains = [
		...new Set(
			items.map(({ url }) => new URL(url).hostname.replace(/^www\./, "")),
		),
	];
	const linksList = items.map(({ url, title }) => (
		<a
			key={url}
			href={url}
			target="_blank"
			rel="noopener noreferrer"
			title={url}
		>
			{title}
			<span>{new URL(url).host}</span>
		</a>
	));
	return items.length === 1 ? (
		<div className={styles["sources"]}>{linksList}</div>
	) : (
		<details className={styles["sources"]}>
			<summary>
				{t("sources", items.length)} · {domains.join(", ")}
			</summary>
			{linksList}
		</details>
	);
}
