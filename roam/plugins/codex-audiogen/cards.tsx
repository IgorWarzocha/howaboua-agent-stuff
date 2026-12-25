import { Stack } from "@earendil-works/elanor-react";
import { type FacetSelf, lastName } from "@earendil-works/pi-roam/v1";
import {
	type CardCall,
	type Label,
	PathChip,
	type ToolCall,
	toolCard,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { AUDIOGEN_TOOL } from "./contract.ts";
import { messages } from "./messages.ts";

function savedPaths(call: ToolCall): string[] {
	const data = call.subject ?? call.details;
	if (
		call.status !== "done" ||
		!data ||
		typeof data !== "object" ||
		Array.isArray(data) ||
		!Array.isArray(data["paths"])
	) {
		return [];
	}
	return data["paths"].filter(
		(path): path is string => typeof path === "string" && path.length > 0,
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
		hasResult: (call) => savedPaths(call).length > 0,
		result: SavedAudio,
	});
}

function SavedAudio({ call }: { call: ToolCall }) {
	return (
		<Stack align="start" gap="xxSmall">
			{savedPaths(call).map((path) => (
				<PathChip key={path} path={path} label={lastName(path)} />
			))}
		</Stack>
	);
}
