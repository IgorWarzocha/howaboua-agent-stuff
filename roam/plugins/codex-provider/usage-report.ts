export const usageEnglish = {
	usageTitle: "Codex usage",
	usageScope:
		"This conversation’s openai-codex totals include Direct mode and all accounts that use this provider ID. Costs are estimates, not subscription charges.",
	usageLoading: "Loading usage…",
	usageUnavailable: "Usage is unavailable for this conversation.",
	usageEmpty: "No Codex usage recorded in this conversation.",
	usageTotal: "Total tokens",
	usageInput: "Uncached input",
	usageOutput: "Output",
	usageRead: "Cache reads",
	usageWrite: "Cache writes",
	usageCost: "Estimated cost",
	usageUnpriced: "No price recorded",
};

function record(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function counter(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

// Roam sends the loaded pi-ai provider’s ID, not the thing ID. Both routes use the
// Codex provider in worker.ts. Durable records the returned message.provider/model.
const prefix = "openai-codex/";

export function usageReport(view: unknown) {
	if (!record(view) || !record(view.docs)) return undefined;
	const ledger = view.docs["pi.usage"];
	if (ledger === undefined) return [];
	if (!record(ledger) || !record(ledger.models)) return undefined;
	const rows = [];
	for (const [key, usage] of Object.entries(ledger.models)) {
		if (!key.startsWith(prefix)) continue;
		if (!record(usage)) return undefined;
		const { input, output, cacheRead, cacheWrite, totalTokens, cost } = usage;
		if (
			!counter(input) ||
			!counter(output) ||
			!counter(cacheRead) ||
			!counter(cacheWrite) ||
			!counter(totalTokens) ||
			!record(cost) ||
			!counter(cost.total)
		)
			return undefined;
		const tokens = totalTokens || input + output + cacheRead + cacheWrite;
		if (tokens || cost.total)
			rows.push({
				model: key.slice(prefix.length),
				input,
				output,
				cacheRead,
				cacheWrite,
				tokens,
				usd: cost.total,
			});
	}
	return rows.sort((a, b) => b.usd - a.usd || b.tokens - a.tokens);
}
