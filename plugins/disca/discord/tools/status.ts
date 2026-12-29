import {
	bool,
	described,
	obj,
	oneOf,
	opt,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import {
	DISCORD_PRESENCE_STATUSES,
	DISCORD_STATUS_TYPES,
	type DiscordPresenceUpdate,
	MAX_STATUS_LENGTH,
} from "../presence.ts";

const resultSchema = obj({
	text: str(),
	type: oneOf(...DISCORD_STATUS_TYPES),
	status: oneOf(...DISCORD_PRESENCE_STATUSES),
	napping: bool(),
});

export type DiscordStatusToolResult = Static<typeof resultSchema>;

export function discordStatusTool(
	updateStatus: (
		input: DiscordPresenceUpdate,
	) => Promise<DiscordStatusToolResult>,
) {
	return defineTool({
		name: "mood",
		direct: true,
		scope: "main",
		description:
			"Set your public Discord status. {} reads it. Changes during a nap show when you wake",
		parameters: obj({
			text: opt(
				described(
					str({ min: 1, max: MAX_STATUS_LENGTH }),
					"Sets type to Custom unless specified",
				),
			),
			type: opt(oneOf(...DISCORD_STATUS_TYPES)),
			status: opt(oneOf(...DISCORD_PRESENCE_STATUSES)),
			reset: opt(described(bool(), "Pass true alone to restore defaults")),
		}),
		structuredOutputSchema: resultSchema,
		replay: "safe",
		async execute(input, _api, context) {
			context.abortSignal?.throwIfAborted();
			if (
				input.reset &&
				(input.text !== undefined ||
					input.type !== undefined ||
					input.status !== undefined)
			) {
				throw new Error(
					"Pass reset: true by itself without text, type, or status.",
				);
			}
			const next = await updateStatus(input);
			const label =
				next.type === "Custom" ? next.text : `${next.type} ${next.text}`;
			const note = next.napping
				? " (currently showing Napping while napping; this will show when awake)"
				: "";
			return {
				output: [
					{
						type: "text",
						text: `Discord status: ${next.status} · ${label}${note}`,
					},
				],
				structuredOutput: next,
			};
		},
	});
}
