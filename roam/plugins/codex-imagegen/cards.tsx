import { Button, Stack } from "@earendil-works/elanor-react";
import {
	agentTool,
	type FacetSelf,
	type ThingId,
	lastName,
} from "@earendil-works/pi-roam/v1";
import {
	useSessionSide,
	type CardCall,
	PathChip,
	type ToolCall,
	toolCard,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { ImagegenSettingsKind } from "./contract.ts";
import { messages } from "./messages.ts";

function imageResults(call: ToolCall, key: "paths" | "ids" = "paths") {
	const data = call.subject ?? call.details;
	if (
		call.status !== "done" ||
		!data ||
		typeof data !== "object" ||
		Array.isArray(data) ||
		!Array.isArray(data[key])
	)
		return [];
	return data[key].filter(
		(path): path is string => typeof path === "string" && path.length > 0,
	);
}

function exporting(call: CardCall) {
	return (
		call.args.kind === "object" && call.args.value["export_path"] !== undefined
	);
}
function options(call: CardCall) {
	return (
		call.args.kind === "object" &&
		call.args.value["prompt"] === undefined &&
		call.args.value["export_path"] === undefined
	);
}

export function registerCards(self: FacetSelf) {
	toolCard(self, agentTool(ImagegenSettingsKind.name, "imagegen"), {
		describe: (call) => ({
			kind: "file",
			verb: messages.message(
				exporting(call) ? "exported" : options(call) ? "help" : "created",
			),
		}),
		running: (call) => ({
			kind: "file",
			verb: messages.message(
				exporting(call)
					? "exporting"
					: options(call)
						? "checking"
						: "generating",
			),
		}),
		hasResult: (call) =>
			imageResults(call).length > 0 || imageResults(call, "ids").length > 0,
		result: SavedImages,
	});
}

function SavedImages({ call }: { call: ToolCall }) {
	const side = useSessionSide();
	const { t } = useMessages(messages);
	return (
		<Stack align="start" gap="xxSmall">
			{imageResults(call, "ids").map((id, index) => (
				<Button
					key={id}
					density="compact"
					disabled={!side}
					onClick={() => side?.open(id as ThingId)}
				>
					{t("openImage")} {index + 1}
				</Button>
			))}
			{imageResults(call).map((path) => (
				<PathChip key={path} path={path} label={lastName(path)} />
			))}
		</Stack>
	);
}
