import {
	CHATGPT_CATALOG_URL,
	daybreakProgram,
	type CatalogHints,
} from "../shared/daybreak.ts";
import { chatgptAccountId } from "../shared/codex-auth/account.ts";
import type { Provider } from "@earendil-works/pi-roam/v1";

type Options = Parameters<Provider["stream"]>[2];

function record(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value);
}

// Bind eligibility to the authenticated subscription and the post-hook model.
// Never forward an arbitrary endpoint's credentials to ChatGPT for discovery.
export async function applyDaybreakAccess(
	payload: unknown,
	baseUrl: string,
	options: Options,
	enabled: boolean | null,
	hints?: CatalogHints,
) {
	options?.signal?.throwIfAborted();
	const canonical = [
		"https://chatgpt.com/backend-api",
		"https://chatgpt.com/backend-api/codex",
		"https://chatgpt.com/backend-api/codex/responses",
	].includes(baseUrl.replace(/\/+$/, ""));
	if (record(payload) && typeof payload["model"] === "string") {
		const { access_programs: _access, ...body } = payload;
		const token = canonical && options?.apiKey;
		const accountId = token && chatgptAccountId(token);
		const cyber = accountId
			? await daybreakProgram(
					CHATGPT_CATALOG_URL,
					new Headers({
						authorization: "Bearer " + token,
						"chatgpt-account-id": accountId,
						originator: "codex_cli_rs",
						"OpenAI-Beta": "responses=experimental",
						accept: "application/json",
					}),
					options ?? {},
					payload["model"],
					enabled,
					hints,
				)
			: undefined;
		options?.signal?.throwIfAborted();
		if (cyber) return { ...body, access_programs: { cyber } };
		if (!enabled) return body;
	}
	if (enabled)
		throw new Error(
			"Could not confirm Daybreak access for this model. Turn off Daybreak in Howaboua Codex settings or choose another model.",
		);
	return payload;
}
