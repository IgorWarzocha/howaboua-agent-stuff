import { createHash } from "node:crypto";
import type { Provider } from "@earendil-works/pi-roam/v1";

type Options = Parameters<Provider["stream"]>[2];
type Catalog = Map<string, string[]>;
const catalogs = new Map<
	string,
	{ expires: number; programs: Catalog | undefined }
>();
const catalogUrl =
	"https://chatgpt.com/backend-api/codex/models?client_version=0.162.0";

function record(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value);
}

async function discover(token: string, options: Options): Promise<Catalog> {
	const claims: unknown = JSON.parse(
		Buffer.from(token.split(".")[1] ?? "", "base64url").toString(),
	);
	const auth = record(claims) && claims["https://api.openai.com/auth"];
	if (
		!record(auth) ||
		typeof auth["chatgpt_account_id"] !== "string" ||
		!auth["chatgpt_account_id"]
	)
		throw new Error("Missing Codex account");
	const timeout = AbortSignal.timeout(5000);
	const response = await (options?.fetch ?? fetch)(catalogUrl, {
		redirect: "error",
		signal: options?.signal
			? AbortSignal.any([options.signal, timeout])
			: timeout,
		headers: {
			authorization: "Bearer " + token,
			"chatgpt-account-id": auth["chatgpt_account_id"],
			originator: "codex_cli_rs",
			"OpenAI-Beta": "responses=experimental",
			accept: "application/json",
		},
	});
	if (!response.ok || !response.body) {
		await response.body?.cancel();
		throw new Error("Catalog unavailable");
	}
	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	let text = "";
	let bytes = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			bytes += value.byteLength;
			if (bytes > 2 * 1024 * 1024) throw new Error("Catalog too large");
			text += decoder.decode(value, { stream: true });
		}
	} finally {
		await reader.cancel().catch(() => undefined);
		reader.releaseLock();
	}
	const data: unknown = JSON.parse(text + decoder.decode());
	if (!record(data) || !Array.isArray(data["models"]))
		throw new Error("Invalid catalog");
	const catalog: Catalog = new Map();
	for (const item of data["models"]) {
		if (
			!record(item) ||
			typeof item["slug"] !== "string" ||
			!record(item["available_access_programs"])
		)
			continue;
		const programs = item["available_access_programs"]["cyber"];
		if (
			Array.isArray(programs) &&
			programs.every((value): value is string => typeof value === "string")
		)
			catalog.set(item["slug"], programs);
	}
	return catalog;
}

async function accountPrograms(token: string, options: Options) {
	const key = createHash("sha256").update(token).digest("hex");
	const cached = catalogs.get(key);
	if (cached && cached.expires > Date.now()) return cached.programs;
	const programs = await discover(token, options).catch(() => undefined);
	options?.signal?.throwIfAborted();
	catalogs.delete(key);
	if (catalogs.size >= 8) catalogs.delete(catalogs.keys().next().value!);
	catalogs.set(key, {
		programs,
		expires: Date.now() + (programs ? 300_000 : 30_000),
	});
	return programs;
}

// Bind eligibility to the authenticated subscription and the post-hook model.
// Never forward an arbitrary endpoint's credentials to ChatGPT for discovery.
export async function applyDaybreakAccess(
	payload: unknown,
	baseUrl: string,
	options: Options,
	enabled: boolean,
) {
	options?.signal?.throwIfAborted();
	const canonical = [
		"https://chatgpt.com/backend-api",
		"https://chatgpt.com/backend-api/codex",
		"https://chatgpt.com/backend-api/codex/responses",
	].includes(baseUrl.replace(/\/+$/, ""));
	if (record(payload) && typeof payload["model"] === "string") {
		const { access_programs: _access, ...body } = payload;
		const catalog =
			canonical && options?.apiKey
				? await accountPrograms(options.apiKey, options)
				: undefined;
		options?.signal?.throwIfAborted();
		const programs = catalog?.get(payload["model"]);
		const cyber = (
			enabled ? ["daybreak_blue", "daybreak_red"] : ["standard"]
		).find((value) => programs?.includes(value));
		if (cyber) return { ...body, access_programs: { cyber } };
		if (!enabled) return body;
	}
	if (enabled)
		throw new Error(
			"Could not confirm Daybreak access for this model. Turn off Daybreak in Howaboua Codex settings or choose another model.",
		);
	return payload;
}
