import { chord, type ConversationId } from "@earendil-works/pi-roam/v1/worker";
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { unknown } from "@earendil-works/pi-roam/v1";
import { readKnownAudioThing } from "../../shared/roam-media/audio.ts";
import { readKnownImageThing } from "../../shared/roam-media/images.ts";
import { currentToolOrigin } from "../../turns/origin.ts";
import {
	DISCORD_SEND_USAGE,
	discordSendParameters,
	parseDiscordToolInput,
	type DiscordDeliveryResult,
	type DiscordToolInput,
} from "../delivery/send-schema.ts";

type Send = (
	input: DiscordToolInput,
	requestId: string | undefined,
	taskId: string,
	signal?: AbortSignal,
) => Promise<DiscordDeliveryResult>;

export function discordSendTool(main: ConversationId, send: Send) {
	return defineTool({
		name: "discord_send",
		direct: true,
		scope: "main",
		description: "Send a rich Discord post, reaction or DM. {}→args",
		parameters: discordSendParameters,
		structuredOutputSchema: unknown(),
		replay: "unsafe",
		async execute(raw, api, context) {
			if (!Object.keys(raw).length) {
				return {
					output: [{ type: "text", text: DISCORD_SEND_USAGE }],
					structuredOutput: DISCORD_SEND_USAGE,
				};
			}
			const input = parseDiscordToolInput(raw, async (kind, id) => {
				const media = await chord(
					async (ctx) =>
						kind === "audio"
							? readKnownAudioThing(id, ctx)
							: readKnownImageThing(id, ctx),
					context,
				);
				context.abortSignal?.throwIfAborted();
				if (!media)
					throw new Error(
						`${kind === "audio" ? "Audio" : "Image"} Thing unavailable or unreadable.`,
					);
				return media;
			});
			const origin = await currentToolOrigin(api, context);
			context.abortSignal?.throwIfAborted();
			if (!origin)
				throw new Error(
					"Cannot verify a live turn. Send directly, not from a detached cell or wait.",
				);
			const { requestId } = origin;
			if (!requestId && api.conversationId !== main)
				throw new Error("Discord follow-ups require your main conversation.");
			const result = await send(
				input,
				requestId,
				String(api.taskId),
				context.abortSignal,
			);
			const ids = result.messageIds.join(", ");
			const effects = [
				ids && `messages ${ids}`,
				result.sentFiles ? `${result.sentFiles} file(s)` : "",
				result.reacted ? "reaction" : "",
			].filter(Boolean);
			return {
				output: [
					{ type: "text", text: `Discord confirmed: ${effects.join("; ")}.` },
				],
				structuredOutput: {
					messageIds: result.messageIds,
					sentFiles: result.sentFiles,
					sentText: result.sentText,
					reacted: result.reacted,
					...(result.messageId ? { messageId: result.messageId } : {}),
				},
			};
		},
	});
}
