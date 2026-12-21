import type { CodexRateLimitResetCredit } from "../codex-usage/payload.ts";
import type { RedemptionJob } from "./state.ts";

export interface CreditInventory {
	accountKey: string;
	credits: CodexRateLimitResetCredit[];
}

export function planRedemptions(
	inventory: CreditInventory,
	minutes: number,
	now: number,
): RedemptionJob[] {
	const jobs: RedemptionJob[] = [];
	for (const credit of inventory.credits) {
		if (credit.status !== "available" || !credit.id || !credit.expiresAt)
			continue;
		if (credit.resetType && credit.resetType !== "codex_rate_limits") continue;
		const expiresAt = Date.parse(credit.expiresAt);
		if (!(expiresAt > now)) continue;
		jobs.push({
			accountKey: inventory.accountKey,
			creditId: credit.id,
			dueAt: expiresAt - minutes * 60_000,
			expiresAt,
		});
	}
	return jobs.sort((a, b) => a.dueAt - b.dueAt);
}

// Node clamps delays above a signed 32-bit integer to one millisecond.
// Re-arm long deadlines without making another usage request.
export function atDeadline(dueAt: number, fire: () => void): () => void {
	let timer: NodeJS.Timeout;
	function arm() {
		const remaining = dueAt - Date.now();
		timer = setTimeout(
			() => {
				if (Date.now() < dueAt) arm();
				else fire();
			},
			Math.min(2_147_483_647, Math.max(0, remaining)),
		).unref();
	}
	arm();
	return () => clearTimeout(timer);
}
