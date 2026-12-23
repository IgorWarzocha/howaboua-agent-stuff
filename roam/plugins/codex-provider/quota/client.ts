import { chatgptAccountId } from "../shared/codex-auth/account.ts";
import {
	whamPayload,
	parseCodexUsagePayload,
	parseCodexRateLimitResetConsumePayload,
} from "../shared/wham-quota.ts";
// Subscription-only WHAM requests. Passive reads never opt into Reserve routing.
import { createHash } from "node:crypto";
import type { QuotaSummary } from "./contract.ts";
function record(value: unknown): Record<string, unknown> {
	return value && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};
}
function label(value: unknown) {
	return typeof value === "string" ? value.trim() : "";
}
function number(value: unknown, fallback = 0) {
	return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}
function count(value: unknown) {
	const n =
		typeof value === "string" && value.trim()
			? Number(value)
			: number(value, -1);
	return Number.isSafeInteger(n) && n >= 0 ? n : -1;
}
function hash(value: string) {
	return createHash("sha256").update(value).digest("hex");
}
export function quotaAccount(token: string | undefined) {
	if (!token) throw new Error("Missing subscription");
	const accountId = chatgptAccountId(token)?.trim();
	if (!accountId) throw new Error("Missing account");
	const headers = {
		authorization: "Bearer " + token,
		"chatgpt-account-id": accountId,
		accept: "application/json",
		"OAI-Language": "en",
		originator: "pi",
	};
	const key = hash(accountId);
	async function request(path: string, signal: AbortSignal, body?: string) {
		signal.throwIfAborted();
		const response = await fetch(
			"https://chatgpt.com/backend-api/wham/" + path,
			{
				redirect: "error",
				signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
				...(body
					? {
							method: "POST",
							headers: { ...headers, "content-type": "application/json" },
							body,
						}
					: { headers }),
			},
		);
		if (!response.ok) {
			await response.body?.cancel();
			throw new Error("Codex quota unavailable");
		}
		return whamPayload(await response.json(), headers["chatgpt-account-id"]);
	}
	async function credits(signal: AbortSignal) {
		return inventory(await request("rate-limit-reset-credits", signal), key);
	}
	return {
		key,
		credits,
		async usage(signal: AbortSignal) {
			const payload = await request("usage", signal);
			const available = count(
				record(payload["rate_limit_reset_credits"])["available_count"],
			);
			const details =
				available === 0
					? undefined
					: await credits(signal).catch(() => undefined);
			signal.throwIfAborted();
			return summary(payload, details);
		},
		async consume(credit: Credit, signal: AbortSignal) {
			if (credit.account !== key || credit.expires <= Date.now())
				throw new Error("Credit no longer valid");
			const response = await request(
				"rate-limit-reset-credits/consume",
				signal,
				JSON.stringify({
					credit_id: credit.id,
					redeem_request_id: credit.request,
				}),
			);
			return (
				parseCodexRateLimitResetConsumePayload(response).outcome !== "unknown"
			);
		},
	};
}
export interface Credit {
	account: string;
	id: string;
	expires: number;
	request: string;
}
function inventory(payload: Record<string, unknown>, account: string) {
	const available = count(payload["available_count"]);
	if (available < 0 || (available > 0 && !Array.isArray(payload["credits"])))
		throw new Error("Reset credits unavailable");
	const credits: Credit[] = [];
	if (available && Array.isArray(payload["credits"]))
		for (const entry of payload["credits"]) {
			const item = record(entry),
				id = label(item["id"]),
				expires = Date.parse(label(item["expires_at"]));
			if (
				!id ||
				!(expires > Date.now()) ||
				item["status"] !== "available" ||
				(item["reset_type"] != null &&
					item["reset_type"] !== "codex_rate_limits")
			)
				continue;
			credits.push({
				account,
				id,
				expires,
				request: hash(JSON.stringify([account, id])),
			});
		}
	return { available, credits: credits.sort((a, b) => a.expires - b.expires) };
}
function summary(
	payload: Record<string, unknown>,
	details?: ReturnType<typeof inventory>,
): QuotaSummary {
	const windows: QuotaSummary["windows"] = [];
	const snapshot = parseCodexUsagePayload(payload);
	for (const limit of snapshot.limits) {
		const name =
			label(limit.limitName) ||
			(["codex", "additional"].includes(limit.limitId)
				? "Codex"
				: limit.limitId);
		for (const value of [limit.primary, limit.secondary]) {
			if (value)
				windows.push({
					name,
					minutes: value.windowMinutes ?? 0,
					used: value.usedPercent ?? -1,
					reset: value.resetsAt ?? 0,
				});
		}
	}
	return {
		plan: label(snapshot.planType),
		windows,
		available:
			details?.available ??
			count(record(payload["rate_limit_reset_credits"])["available_count"]),
		expires: details?.credits.map((c) => c.expires) ?? [],
	};
}
