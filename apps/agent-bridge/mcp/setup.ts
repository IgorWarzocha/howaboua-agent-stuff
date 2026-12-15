import { readFileSync } from "node:fs";

import { object, post } from "./relay.ts";

const hex = /^[a-f0-9]{64}$/;

try {
	const input: unknown = JSON.parse(readFileSync(0, "utf8"));
	if (!object(input)) throw Error("Invalid claim");
	const { code, token } = input;
	if (
		typeof code !== "string" ||
		!hex.test(code) ||
		typeof token !== "string" ||
		!hex.test(token) ||
		code === token
	)
		throw Error("Invalid claim credentials");
	const response = await post(process.env.DOT_RELAY_URL, "claim", {
		code,
		token,
	});
	if (response.status !== 200) throw Error("Claim rejected");
	const result: unknown = await response.json();
	if (!object(result) || result.ok !== true || typeof result.label !== "string")
		throw Error("Invalid claim response");
} catch {
	console.error(
		"Claim not confirmed. Check the connection before trying another code.",
	);
	process.exitCode = 1;
}
