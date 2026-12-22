import { resolveFastModeServiceTier } from "../shared/transport/request-policy.ts";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { resolveProviderPolicy } from "../adapter/provider-policy.ts";
import type { ProviderState } from "../adapter/state.ts";
import { fetchCodexUsageStatus } from "../codex-usage/client.ts";
import { formatResetShort } from "../codex-usage/format.ts";
import type { CodexUsageWindow } from "../codex-usage/payload.ts";
import { codexUltrafastCostMultiplier } from "../shared/transport/openai-codex/usage.ts";

const STATUS_KEY = "codex-provider";

export function createCodexProviderStatus(state: ProviderState) {
	let generation = 0;
	let tick: ReturnType<typeof setTimeout> | undefined;
	const clear = (ctx: ExtensionContext) => {
		clearTimeout(tick);
		generation++;
		if (ctx.hasUI) ctx.ui.setStatus(STATUS_KEY, undefined);
	};
	return {
		clear,
		async refresh(ctx: ExtensionContext): Promise<void> {
			clearTimeout(tick);
			const current = ++generation;
			if (!ctx.hasUI) return;
			const policy = resolveProviderPolicy(ctx, state.config);
			if (!state.config.ui.statusLine || !policy.verbosityOverride) {
				ctx.ui.setStatus(STATUS_KEY, undefined);
				return;
			}
			const { openai } = state.config;
			const usage = policy.codexTransport
				? await fetchCodexUsageStatus(ctx)
				: undefined;
			if (generation !== current) return;
			const fast = policy.serviceTierOverride
				? resolveFastModeServiceTier(openai.fast, ctx.model?.id)
				: undefined;
			const labels = [
				policy.configuredResponsesModel ? "configured model" : undefined,
				policy.nativeCompaction ? "compact v2" : undefined,
				fast === "priority" ? "fast" : fast,
				fast === "ultrafast" &&
				codexUltrafastCostMultiplier(ctx.model?.id) === undefined
					? "base cost estimate"
					: undefined,
				policy.codexTransport && openai.daybreak ? "Daybreak" : undefined,
			];
			const verbosity =
				openai.verbosity === "medium"
					? "mid"
					: openai.verbosity === "high"
						? "hi"
						: openai.verbosity;
			const render = () => {
				let counting = false;
				const quota = (label: string, window: CodexUsageWindow | undefined) => {
					if (window?.usedPercent === undefined) return;
					const left = 100 - Math.max(0, Math.min(100, window.usedPercent));
					const text = `${label}: ${Math.round(left)}% left`;
					if (!window.resetsAt || window.resetsAt * 1000 <= Date.now())
						return text;
					counting = true;
					return `${text}, resets in ${formatResetShort(window.resetsAt)}`;
				};
				const parts = [
					...labels,
					quota("5h", usage?.fiveHour),
					quota("weekly", usage?.weekly),
				]
					.filter(Boolean)
					.join(" • ");
				const { theme } = ctx.ui;
				ctx.ui.setStatus(
					STATUS_KEY,
					theme.fg("accent", "Codex provider") +
						theme.fg("dim", ` V: ${verbosity}${parts ? ` • ${parts}` : ""}`),
				);
				if (counting) tick = setTimeout(render, 60_000).unref();
			};
			render();
		},
	};
}
