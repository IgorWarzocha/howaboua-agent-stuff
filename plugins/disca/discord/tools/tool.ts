import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { unknown } from "@earendil-works/pi-roam/v1";
import { requestIdForCurrentTool } from "../../turns/origin.ts";
import {
	DISCORD_SEND_USAGE,
	discordSendParameters,
	parseDiscordToolInput,
	type DiscordDeliveryResult,
	type DiscordToolInput,
} from "../delivery/send-schema.ts";

type Send = (
	input: DiscordToolInput,
	requestId: string,
	taskId: string,
	signal?: AbortSignal,
) => Promise<DiscordDeliveryResult>;

export function discordSendTool(send: Send) {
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
			const input = parseDiscordToolInput(raw);
			const requestId = await requestIdForCurrentTool(api, context);
			context.abortSignal?.throwIfAborted();
			if (!requestId)
				throw new Error(
					"Send from the current Discord turn, not a detached cell or wait.",
				);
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
