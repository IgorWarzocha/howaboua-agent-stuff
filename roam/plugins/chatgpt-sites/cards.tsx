import { FileCard } from "@earendil-works/elanor-react";
import type { FacetSelf } from "@earendil-works/pi-roam/v1";
import { LayersIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import {
	type ToolCall,
	toolCard,
	type CardCall,
	type Label,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { SITES_TOOL, DOCUMENTATION_TOOL } from "./contract.ts";
import { messages } from "./messages.ts";
import { publication, checkedPublication } from "./publication.ts";

function result(call: ToolCall) {
	if (call.status !== "done") return;
	if (call.subject) return checkedPublication(call.subject);
	if (call.args.kind === "object")
		return publication(
			call.args.value["resource"],
			call.args.value["action"],
			call.output,
		);
}

function label(call: CardCall, key: "called" | "calling"): Label {
	const args = call.args.kind === "object" ? call.args.value : undefined;
	const object = [args?.["resource"], args?.["action"]]
		.filter((word) => typeof word === "string")
		.join(".");
	return {
		kind: "tool",
		verb: messages.message(key),
		...(object ? { object } : {}),
	};
}

export function registerCards(self: FacetSelf) {
	toolCard(self, DOCUMENTATION_TOOL, {
		describe: () => ({ kind: "read", verb: messages.message("docs") }),
		running: () => ({ kind: "read", verb: messages.message("reading") }),
	});
	toolCard(self, SITES_TOOL, {
		describe: (call) => label(call, "called"),
		running: (call) => label(call, "calling"),
		hasResult: (call) => result(call) !== undefined,
		result: Publication,
	});
}

function Publication({ call }: { call: ToolCall }) {
	const { t } = useMessages(messages);
	const item = result(call);
	if (!item) return null;
	const { title, url, status } = item;
	const host = url ? new URL(url).host : "";
	return (
		<FileCard.Root>
			<FileCard.Icon>
				<LayersIcon />
			</FileCard.Icon>
			<FileCard.Title
				{...(url
					? {
							render: (
								<a
									aria-label={title || host}
									href={url}
									target="_blank"
									rel="noopener noreferrer"
								/>
							),
						}
					: {})}
			>
				{title || host || t("deployment")}
			</FileCard.Title>
			<FileCard.Description>
				{[title && host, status].filter(Boolean).join(" · ")}
			</FileCard.Description>
		</FileCard.Root>
	);
}
