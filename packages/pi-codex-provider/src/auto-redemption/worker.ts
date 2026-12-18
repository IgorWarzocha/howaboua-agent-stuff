import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
	isObject,
	normalizeProviderConfig,
	PROVIDER_CONFIG_BASENAME,
} from "../adapter/activation/config.ts";
import {
	consumeResetCredit,
	fetchCodexRateLimitResetCredits,
	storedCodexUsageRequest,
} from "../codex-usage/client.ts";
import { lockJob, readJob, removeJob } from "./state.ts";

function storedRequest(agentDir: string) {
	return storedCodexUsageRequest(
		JSON.parse(readFileSync(join(agentDir, "auth.json"), "utf8")),
	);
}

export async function discoverCredits(agentDir: string) {
	try {
		const request = storedRequest(agentDir);
		if (!request) return;
		const result = await fetchCodexRateLimitResetCredits(
			request,
			AbortSignal.timeout(10_000),
		);
		if (result)
			return { accountKey: request.accountKey, credits: result.credits };
	} catch {
		// Discovery failure is not evidence that outstanding credits disappeared.
	}
}

export async function runJob(
	agentDir: string,
	id: string,
	mode: "pi" | "system",
): Promise<string> {
	let unlock: (() => void) | undefined;
	try {
		unlock = lockJob(agentDir, id);
		if (!unlock) return "skipped";
		const config: unknown = JSON.parse(
			readFileSync(join(agentDir, PROVIDER_CONFIG_BASENAME), "utf8"),
		);
		if (!isObject(config)) return "skipped";
		const settings = normalizeProviderConfig(config).openai;
		if (settings.autoRedeemResets !== mode) return "skipped";
		const job = readJob(agentDir, id);
		const now = Date.now();
		if (
			!job ||
			now < job.dueAt ||
			now >= job.expiresAt ||
			job.dueAt !== job.expiresAt - settings.redeemBeforeExpiryMinutes * 60_000
		)
			return "skipped";
		const request = storedRequest(agentDir);
		if (!request || request.accountKey !== job.accountKey) return "failed";
		// Different installations can schedule the same credit. The server key must not depend on the local job path.
		const key = createHash("sha256")
			.update(JSON.stringify([job.accountKey, job.creditId]))
			.digest("hex");
		const { outcome } = await consumeResetCredit(
			request,
			key,
			AbortSignal.timeout(10_000),
			job.creditId,
		);
		if (outcome !== "unknown") removeJob(agentDir, id);
		return outcome;
	} catch {
		return "failed";
	} finally {
		unlock?.();
	}
}

if (import.meta.main) {
	const [, , agentDir, id] = process.argv;
	if (!agentDir || !id) process.exitCode = 1;
	else
		void runJob(agentDir, id, "system").then((outcome) => {
			if (outcome === "failed" || outcome === "unknown") process.exitCode = 1;
		});
}
