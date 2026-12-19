import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { fetchUltraUsage } from "./client.ts";
import { formatUltraUsageText, openUltraUsageScreen } from "./screen.ts";

export function registerGoogleUltraUsage(pi: ExtensionAPI): void {
	pi.registerCommand("google-usage", {
		description:
			"View Google AI Ultra third-party pilot allowance and per-model share",
		handler: async (args, ctx) => {
			if (args.trim()) {
				ctx.ui.notify("Use /google-usage without arguments.", "info");
				return;
			}
			if (ctx.hasUI) {
				await openUltraUsageScreen(ctx);
				return;
			}
			try {
				const snapshot = await fetchUltraUsage(ctx);
				ctx.ui.notify(formatUltraUsageText(snapshot), "info");
			} catch (error) {
				ctx.ui.notify(
					error instanceof Error ? error.message : String(error),
					"error",
				);
			}
		},
	});
}
