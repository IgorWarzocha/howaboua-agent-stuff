// Subscription-only WHAM requests. Passive reads never opt into Reserve routing.
import { createHash } from "node:crypto";
import type { QuotaSummary } from "./quota-contract.ts";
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
	const claims: unknown = JSON.parse(
		Buffer.from(token.split(".")[1] ?? "", "base64url").toString(),
	);
	const accountId = label(
		record(record(claims)["https://api.openai.com/auth"])["chatgpt_account_id"],
	);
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
		const payload = record(await response.json());
		if (payload["account_id"] != null && payload["account_id"] !== accountId)
			throw new Error("Account changed");
		return payload;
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
				response["code"] === "reset" ||
				response["code"] === "already_redeemed" ||
				response["code"] === "no_credit" ||
				response["code"] === "nothing_to_reset"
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
	function add(name: string, source: unknown) {
		const limit = record(source);
		for (const raw of [
			limit["primary_window"] ?? limit["primary"],
			limit["secondary_window"] ?? limit["secondary"],
		]) {
			const value = record(raw);
			const minutes = number(
				value["window_minutes"],
				Math.ceil(number(value["limit_window_seconds"]) / 60),
			);
			const used = number(value["used_percent"], -1),
				reset = number(value["resets_at"], number(value["reset_at"]));
			if (minutes || used >= 0 || reset)
				windows.push({ name, minutes, used, reset });
		}
	}
	add("Codex", payload["rate_limit"]);
	if (Array.isArray(payload["additional_rate_limits"]))
		for (const entry of payload["additional_rate_limits"]) {
			const item = record(entry);
			add(
				label(item["limit_name"]) || label(item["metered_feature"]) || "Codex",
				item["rate_limit"] ?? item,
			);
		}
	return {
		plan: label(payload["plan_type"]),
		windows,
		available:
			details?.available ??
			count(record(payload["rate_limit_reset_credits"])["available_count"]),
		expires: details?.credits.map((c) => c.expires) ?? [],
	};
}
