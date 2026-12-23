import {
	type Context,
	described,
	obj,
	opt,
	str,
	unknown,
} from "@earendil-works/pi-roam/v1";
import type { JsonObject } from "../contracts.ts";
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { requestIdForCurrentTool } from "../../turns/origin.ts";

export type DiscordOpsReporter = (
	sinceMs: number,
	context: Context,
) => Promise<JsonObject>;

export const OWNER_DM_REQUIRED =
	"Operations reports require the active, verified owner-directed Discord DM.";

/** An elapsed window such as 30m, 24h or 7d, or a UTC date. */
function parseSince(value = "24h", now = Date.now()): number {
	const elapsed = /^([1-9]\d{0,4})([mhd])$/u.exec(value.trim());
	if (elapsed)
		return (
			now -
			Number(elapsed[1]) *
				{ m: 60_000, h: 3_600_000, d: 86_400_000 }[
					elapsed[2] as "m" | "h" | "d"
				]
		);
	const at = /^\d{4}-\d{2}-\d{2}$/u.test(value)
		? Date.parse(value + "T00:00Z")
		: Number.NaN;
	if (!Number.isFinite(at) || at > now)
		throw new Error(
			"Use a window such as 30m, 24h or 7d, or a past UTC date YYYY-MM-DD.",
		);
	return at;
}

export function discordOpsReportTool(
	report: (
		requestId: string,
		sinceMs: number,
		context: Context,
	) => Promise<JsonObject>,
) {
	return defineTool({
		name: "backstage_report",
		direct: true,
		scope: "main",
		description:
			"Check your model spend, tool failures and held Discord deliveries. Only in a verified owner DM",
		parameters: obj({
			since: opt(
				described(str(), "Lookback (default 24h) or UTC date YYYY-MM-DD"),
			),
		}),
		structuredOutputSchema: unknown(),
		replay: "safe",
		async execute({ since }, api, context) {
			const requestId = await requestIdForCurrentTool(api, context);
			context.abortSignal?.throwIfAborted();
			if (!requestId) throw new Error(OWNER_DM_REQUIRED);
			const snapshot = await report(requestId, parseSince(since), context);
			return {
				structuredOutput: snapshot,
				output: [{ type: "text", text: JSON.stringify(snapshot) }],
			};
		},
	});
}
