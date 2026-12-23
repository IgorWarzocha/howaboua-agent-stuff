import {
	bool,
	int,
	obj,
	oneOf,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { requestIdForCurrentTool } from "../../turns/origin.ts";

const actionSchema = oneOf("status", "pause", "resume", "reconnect", "restart");
const result = obj({
	action: actionSchema,
	connection: str(),
	intakePaused: bool(),
	queued: int(),
	active: bool(),
	held: bool(),
	reconnectScheduled: bool(),
	restartScheduled: bool(),
	uncertainSends: int(),
});

export type DiscordControlAction = Static<typeof actionSchema>;
export type DiscordControlStatus = Omit<Static<typeof result>, "action">;

export function discordControlTool(
	control: (
		action: DiscordControlAction,
		requestId: string,
		signal?: AbortSignal,
	) => Promise<DiscordControlStatus>,
) {
	return defineTool({
		name: "disca_control",
		direct: true,
		scope: "main",
		description:
			"Inspect Discord intake and delivery holds. Changes require a verified owner-directed turn. reconnect keeps code and settings, restart loads them again. Both run after delivery",
		parameters: obj({ action: actionSchema }),
		structuredOutputSchema: result,
		replay: "unsafe",
		async execute({ action }, api, context) {
			context.abortSignal?.throwIfAborted();
			const requestId = await requestIdForCurrentTool(api, context);
			context.abortSignal?.throwIfAborted();
			const status = await control(
				action,
				requestId ?? "",
				context.abortSignal,
			);
			const text =
				action === "restart"
					? "Restart scheduled after this turn and its delivery."
					: action === "reconnect"
						? "Discord reconnect scheduled after this turn and its delivery."
						: action === "pause"
							? "Intake paused. The current turn can finish. Queued work is retained."
							: action === "resume"
								? "Intake resumed."
								: `Discord ${status.connection}; intake ${status.intakePaused ? "paused" : "open"}; ${status.queued} queued.`;
			return {
				output: [{ type: "text", text }],
				structuredOutput: { action, ...status },
			};
		},
	});
}
