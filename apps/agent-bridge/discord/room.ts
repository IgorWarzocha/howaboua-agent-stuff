#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

const usage = [
	"room read ROOM [--after MESSAGE] [--limit N]",
	"room post ROOM --request-id ID [--reply-to MESSAGE] < text",
	"room react ROOM MESSAGE EMOJI",
].join("\n");
function fail(reason: string): never {
	console.error(reason);
	process.exit(1);
}
function command() {
	const [verb, ...args] = process.argv.slice(2);
	if (verb === "--help" || args.includes("--help")) {
		console.log(usage);
		process.exit(0);
	}
	const string = { type: "string" } as const;
	const options: Record<string, typeof string> =
		verb === "read"
			? { after: string, limit: string }
			: verb === "post"
				? { "request-id": string, "reply-to": string }
				: {};
	const { values, positionals } = parseArgs({
		args,
		options,
		allowPositionals: true,
	});
	const [room, message_id, emoji] = positionals;
	if (positionals.length === (verb === "react" ? 3 : 1)) {
		if (verb === "react")
			return { route: "/react", body: { room, message_id, emoji } };
		if (verb === "read") {
			const limit =
				values.limit === undefined ? undefined : Number(values.limit);
			if (limit !== undefined && !Number.isSafeInteger(limit)) fail(usage);
			return {
				route: "/read_room",
				body: { room, after: values.after, limit },
			};
		}
		if (verb === "post" && values["request-id"])
			return {
				route: "/post_to_room",
				body: {
					room,
					request_id: values["request-id"],
					reply_to: values["reply-to"],
				},
			};
	}
	return fail(usage);
}
async function main() {
	const { route, body } = command();
	const token = process.env.DISCORD_ROOM_TOKEN;
	if (!token || /[^!-~]/.test(token))
		fail("Set DISCORD_ROOM_TOKEN to your room access token");
	const raw = process.env.DISCORD_ROOM_URL ?? "http://127.0.0.1:8787";
	const url = URL.parse(raw);
	if (
		!url ||
		!/^https?:\/\/[^\s\\@/?#]+\/?$/i.test(raw) ||
		(url.protocol === "http:" &&
			!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
	)
		fail("DISCORD_ROOM_URL must be an HTTPS origin, or HTTP on loopback");
	const post = route === "/post_to_room";
	try {
		const reply = await fetch(new URL(route, url), {
			method: "POST",
			headers: {
				Authorization: "Bearer " + token,
				"Content-Type": "application/json",
			},
			body: JSON.stringify(
				post ? { ...body, text: readFileSync(0, "utf8") } : body,
			),
			redirect: "error",
			signal: AbortSignal.timeout(35000),
		});
		if (reply.ok) {
			console.log(JSON.stringify(await reply.json()));
			return;
		}
		console.error("Bridge HTTP " + reply.status);
		const detail = await reply.json().catch(() => null);
		if (typeof detail?.error === "string") console.error(detail.error);
	} catch {
		console.error("Could not confirm a bridge response.");
	}
	if (post)
		console.error("If you retry this post, keep the same request ID and text.");
	process.exitCode = 1;
}
main().catch(() => fail(usage));
