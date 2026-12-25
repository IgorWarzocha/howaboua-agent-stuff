import type {
	ExtensionAPI,
	ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import {
	map,
	obj,
	opt,
	type Static,
	str,
	unknown,
} from "@earendil-works/pi-schema";
import { Text } from "@earendil-works/pi-tui";
import { createPiAudiogenHost } from "./fs-host.ts";
import { renderToolCell } from "./render.ts";
import {
	withToolAudioDetails,
	type CodexToolAudioItem,
} from "./shared/codex-audio/tool-details.ts";
import { AUDIOGEN_DESCRIPTION, AUDIOGEN_TOOL_NAME } from "./shared/contract.ts";
import { runAudiogen } from "./shared/execute.ts";

export const AudiogenParameters = obj(
	{
		action: opt(str()),
		params: opt(map(unknown())),
	},
	{ open: false },
);

export interface AudiogenDetails {
	paths: string[];
	taskId?: string | undefined;
	voiceId?: string | undefined;
	codexAudio?: CodexToolAudioItem[] | undefined;
}

function callLabel(args: unknown): string | undefined {
	if (!args || typeof args !== "object" || Array.isArray(args))
		return undefined;
	const action =
		"action" in args && typeof args.action === "string"
			? args.action
			: undefined;
	if (!action) return "discovery";
	const params =
		"params" in args &&
		args.params &&
		typeof args.params === "object" &&
		!Array.isArray(args.params)
			? (args.params as Record<string, unknown>)
			: undefined;
	const caption =
		params &&
		typeof params["caption"] === "object" &&
		params["caption"] !== null &&
		"description" in params["caption"] &&
		typeof (params["caption"] as Record<string, unknown>)["description"] ===
			"string"
			? ((params["caption"] as Record<string, unknown>)[
					"description"
				] as string)
			: undefined;
	if (caption) {
		const trimmed = caption.trim();
		return `${action}: ${trimmed.length > 60 ? `${trimmed.slice(0, 57)}...` : trimmed}`;
	}
	return action;
}

export function createAudiogenTool(
	pi: ExtensionAPI,
): ToolDefinition<typeof AudiogenParameters, AudiogenDetails | undefined> {
	return {
		name: AUDIOGEN_TOOL_NAME,
		label: AUDIOGEN_TOOL_NAME,
		description: AUDIOGEN_DESCRIPTION,
		parameters: AudiogenParameters,
		async execute(
			_toolCallId,
			params: Static<typeof AudiogenParameters>,
			signal,
			_onUpdate,
			ctx,
		) {
			const host = await createPiAudiogenHost(pi, ctx);
			const result = await runAudiogen(params, host, signal);
			const baseDetails: Record<string, unknown> & {
				paths: string[];
				taskId?: string | undefined;
				voiceId?: string | undefined;
			} = {
				paths: result.paths,
				...(result.taskId ? { taskId: result.taskId } : {}),
				...(result.voiceId ? { voiceId: result.voiceId } : {}),
			};
			const details: AudiogenDetails = withToolAudioDetails(
				baseDetails,
				result.audioItems,
			);
			return {
				content: [{ type: "text", text: result.text }],
				details,
			};
		},
		renderCall(args, theme, context) {
			return renderToolCell(
				context.isPartial
					? "Running audiogen"
					: context.isError
						? "Audiogen failed"
						: "Audiogen",
				callLabel(args),
				theme,
			);
		},
		renderResult(result, _options, theme) {
			const textBlock = result.content.find((item) => item.type === "text");
			const text = theme.fg(
				"dim",
				textBlock?.type === "text" ? textBlock.text : "(no output)",
			);
			return new Text(text, 0, 0);
		},
	};
}
