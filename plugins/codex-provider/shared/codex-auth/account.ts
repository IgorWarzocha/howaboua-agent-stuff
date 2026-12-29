// Routing hints only. Decoding an access token does not authenticate it.
function claim(value: unknown) {
	return typeof value === "string" && value.trim() ? value : undefined;
}

function record(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function authClaims(token: string) {
	const parts = token.split(".");
	if (parts.length !== 3 || !parts[1]) return;
	try {
		const payload: unknown = JSON.parse(
			Buffer.from(parts[1], "base64url").toString("utf8"),
		);
		const auth = record(payload) && payload["https://api.openai.com/auth"];
		return record(auth) ? auth : undefined;
	} catch {
		return;
	}
}

export function codexIdentity(token: string) {
	const auth = authClaims(token);
	return {
		accountId: claim(auth?.["chatgpt_account_id"]),
		userId: claim(auth?.["chatgpt_user_id"]) ?? claim(auth?.["user_id"]),
		fedramp: auth?.["chatgpt_account_is_fedramp"] === true,
	};
}

export function chatgptAccountId(token: string) {
	return codexIdentity(token).accountId;
}
