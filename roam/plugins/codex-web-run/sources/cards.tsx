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

function label(call: CardCall, key: "searched" | "searching"): Label {
	const args = call.args.kind === "object" ? call.args.value : undefined;
	const queries = args?.["search_query"] ?? args?.["image_query"];
	const first = Array.isArray(queries) ? queries[0] : undefined;
	const query =
		first && typeof first === "object" && !Array.isArray(first)
			? first["q"]
			: undefined;
	return {
		kind: "search",
		verb: args?.["find"]
			? messages.message(key === "searched" ? "foundText" : "findingText")
			: args?.["open"] || args?.["click"]
				? messages.message(key === "searched" ? "opened" : "opening")
				: messages.message(key),
		...(typeof query === "string" ? { object: query } : {}),
	};
}

export function registerCards(self: FacetSelf) {
	toolCard(self, agentTool(WebSettingsKind.name, "run"), {
		describe: (call) => label(call, "searched"),
		running: (call) => label(call, "searching"),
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
