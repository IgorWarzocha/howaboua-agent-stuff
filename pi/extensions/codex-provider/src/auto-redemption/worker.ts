import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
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

/** Nobody has to save settings to have the default ones. */
function savedConfig(agentDir: string): Record<string, unknown> {
	try {
		const saved: unknown = JSON.parse(
			readFileSync(join(agentDir, PROVIDER_CONFIG_BASENAME), "utf8"),
		);
		if (!isObject(saved)) throw new Error("Invalid Codex provider settings");
		return saved;
	} catch (error) {
		if (isObject(error) && error["code"] === "ENOENT") return {};
		throw error;
	}
}

export async function discoverCredits(agentDir: string) {
	try {
		const request = storedRequest(agentDir);
		if (!request || request.expired) return;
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
	host: typeof import("@earendil-works/pi-coding-agent").ModelRuntime | string,
): Promise<string> {
	let unlock: (() => void) | undefined;
	try {
		unlock = lockJob(agentDir, id);
		if (!unlock) return "skipped";
		// Recheck the schedule, settings and persisted account after renewal.
		let renewed = false;
		while (true) {
			const settings = normalizeProviderConfig(savedConfig(agentDir)).openai;
			if (settings.autoRedeemResets !== mode) return "skipped";
			const job = readJob(agentDir, id);
			const now = Date.now();
			if (
				!job ||
				now < job.dueAt ||
				now >= job.expiresAt ||
				job.dueAt !==
					job.expiresAt - settings.redeemBeforeExpiryMinutes * 60_000
			)
				return "skipped";
			const request = storedRequest(agentDir);
			if (!request || request.accountKey !== job.accountKey) return "failed";
			if (request.expired) {
				if (renewed) return "failed";
				const Runtime: typeof import("@earendil-works/pi-coding-agent").ModelRuntime =
					typeof host === "string" ? (await import(host)).ModelRuntime : host;
				const runtime = await Runtime.create({
					authPath: join(agentDir, "auth.json"),
					modelsPath: null,
					refreshOnCreate: false,
				});
				await runtime.getAuth("openai-codex", {
					env: {},
					signal: AbortSignal.timeout(10_000),
				});
				await runtime.settleCredentialWrites();
				renewed = true;
				continue;
			}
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
		}
	} catch {
		return "failed";
	} finally {
		unlock?.();
	}
}

if (import.meta.main) {
	const [, , agentDir, id, piEntry] = process.argv;
	if (!agentDir || !id || !piEntry) process.exitCode = 1;
	else
		void (async () => {
			const retryDelaysMs = [15_000, 45_000];
			let outcome = await runJob(agentDir, id, "system", piEntry);
			for (const waitMs of retryDelaysMs) {
				if (outcome !== "failed" && outcome !== "unknown") break;
				const job = readJob(agentDir, id);
				if (!job || Date.now() + waitMs >= job.expiresAt) break;
				await delay(waitMs);
				outcome = await runJob(agentDir, id, "system", piEntry);
			}
			if (outcome === "failed" || outcome === "unknown") process.exitCode = 1;
		})();
}
