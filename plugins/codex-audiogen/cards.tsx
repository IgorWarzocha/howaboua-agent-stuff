import { Button, Stack } from "@earendil-works/elanor-react";
import {
	type FacetSelf,
	lastName,
	type ThingId,
} from "@earendil-works/pi-roam/v1";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import {
	type CardCall,
	type Label,
	PathChip,
	type ToolCall,
	toolCard,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { AUDIOGEN_TOOL } from "./contract.ts";
import { messages } from "./messages.ts";

function resultList(call: ToolCall, key: "ids" | "paths"): string[] {
	const data = call.subject ?? call.details;
	if (
		call.status !== "done" ||
		!data ||
		typeof data !== "object" ||
		Array.isArray(data) ||
		!Array.isArray(data[key])
	) {
		return [];
	}
	return data[key].filter(
		(item): item is string => typeof item === "string" && item.length > 0,
	);
}

function actionOf(call: CardCall): string | undefined {
	if (call.args.kind !== "object") return undefined;
	const action = call.args.value["action"];
	return typeof action === "string" ? action : undefined;
}

function callLabel(call: CardCall, running: boolean): Label {
	const action = actionOf(call);
	if (action === "generate") {
		return {
			kind: "file",
			verb: messages.message(running ? "generating" : "generated"),
		};
	}
	if (action === "extend") {
		return {
			kind: "file",
			verb: messages.message(running ? "extending" : "extended"),
		};
	}
	if (action === "export") {
		return {
			kind: "file",
			verb: messages.message(running ? "exporting" : "exported"),
		};
	}
	return {
		kind: "tool",
		verb: messages.message(running ? "calling" : "called"),
		...(action ? { object: action } : {}),
	};
}

export function registerCards(self: FacetSelf) {
	toolCard(self, AUDIOGEN_TOOL, {
		describe: (call) => callLabel(call, false),
		running: (call) => callLabel(call, true),
		hasResult: (call) =>
			resultList(call, "ids").length > 0 ||
			resultList(call, "paths").length > 0,
		result: SavedAudio,
	});
}

function SavedAudio({ call }: { call: ToolCall }) {
	const side = useSessionSide();
	const { t } = useMessages(messages);
	const ids = resultList(call, "ids");
	const paths = resultList(call, "paths");
	return (
		<Stack align="start" gap="xxSmall">
			{ids.map((id, index) => (
				<Button
					key={id}
					density="compact"
					disabled={!side}
					onClick={() => side?.open(id as ThingId)}
				>
					{ids.length > 1 ? `${t("openAudio")} ${index + 1}` : t("openAudio")}
				</Button>
			))}
			{paths.map((path) => (
				<PathChip key={path} path={path} label={lastName(path)} />
			))}
		</Stack>
	);
}
