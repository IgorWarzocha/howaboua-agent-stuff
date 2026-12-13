import assert from "node:assert/strict";
import test from "node:test";
import site, { createSite } from "./site.ts";

const env = {
	DOT_SITE_MODE: "combined",
	DOT_OWNER_EMAIL: "owner@example.org",
	DOT_RELAY_URL: "https://chat.example.org/dot",
	DOT_RELAY_TOKEN: "d".repeat(64),
	DOT_WHATSAPP_TOKEN: "w".repeat(64),
	DOT_WHATSAPP_MANAGEMENT_TOKEN: "m".repeat(64),
	DISCORD_ROOM_URL: "https://rooms.example.org",
	DISCORD_ROOM_TOKEN: "r".repeat(64),
	DOT_GITHUB_URL: "https://github.example.org/github-dot",
	DOT_GITHUB_TOKEN: "g".repeat(64),
	DOT_GITHUB_MANAGEMENT_TOKEN: "a".repeat(64),
	DOT_HERDR_URL: "https://events.example.org",
	DOT_HERDR_TOKEN: "e".repeat(64),
	DOT_HERDR_GATEWAY_URL: "https://bridge.example.org/mcp/agents",
	DOT_HERDR_READ_TOKEN: "t".repeat(64),
	DOT_HERDR_DELEGATE_TOKEN: "s".repeat(64),
};

function request(method: string, params = {}, email = env.DOT_OWNER_EMAIL) {
	return new Request("https://site.example.org/mcp", {
		method: "POST",
		headers: {
			"oai-authenticated-user-id": "owner",
			"oai-authenticated-user-email": email,
		},
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
	});
}

const direct = new WeakSet<Request>();
const hosted = createSite((req) => direct.has(req));
function call(name: string, args: object, email?: string) {
	const req = request("tools/call", { name, arguments: args }, email);
	direct.add(req);
	return req;
}

const chat = [env.DOT_RELAY_URL, env.DOT_RELAY_TOKEN] as const;
const rooms = [env.DISCORD_ROOM_URL, env.DISCORD_ROOM_TOKEN] as const;
const whatsapp = [
	env.DOT_RELAY_URL,
	env.DOT_WHATSAPP_MANAGEMENT_TOKEN,
] as const;
const github = [env.DOT_GITHUB_URL, env.DOT_GITHUB_MANAGEMENT_TOKEN] as const;
const herdrRead = [
	env.DOT_HERDR_GATEWAY_URL,
	env.DOT_HERDR_READ_TOKEN,
] as const;
const herdrDelegate = [
	env.DOT_HERDR_GATEWAY_URL,
	env.DOT_HERDR_DELEGATE_TOKEN,
] as const;
const phrases = ["hello there"];
const watch = { repo: "org/project", event: "issues", minutes: 10 };
const fixtures: {
	name: string;
	route: readonly [string, string];
	path: string;
	args: object;
	payload?: object;
	reply: object;
	expected?: object;
}[] = [
	{
		name: "discord_recipients",
		route: chat,
		path: "recipients",
		args: {},
		reply: { recipients: [{ id: "12", name: "owner" }] },
	},
	{
		name: "discord_dm",
		route: chat,
		path: "dm",
		args: { recipient_id: "12", request_id: "dm-1", text: "Hello" },
		reply: { ok: true, message_id: "45" },
	},
	{
		name: "discord_read_room",
		route: rooms,
		path: "read_room",
		args: { room: "23", limit: 2, after: "42" },
		reply: { room: "23", messages: [{ id: "43", text: "Hello" }] },
	},
	{
		name: "discord_post",
		route: rooms,
		path: "post_to_room",
		args: { room: "23", request_id: "post-1", text: "Hello", reply_to: "43" },
		reply: { room: "23", message_id: "44" },
	},
	{
		name: "discord_react",
		route: rooms,
		path: "react",
		args: { room: "23", message_id: "44", emoji: "👍" },
		reply: { room: "23", ok: true },
	},
	{
		name: "wake_words",
		route: chat,
		path: "discord/wake_words",
		args: { platform: "discord", action: "add", chat: "23", phrases },
		payload: { action: "add", chat: "23", phrases },
		reply: { phrases },
	},
	{
		name: "wake_words",
		route: whatsapp,
		path: "whatsapp/wake_words",
		args: { platform: "whatsapp", action: "list" },
		payload: { action: "list" },
		reply: { phrases },
	},
	{
		name: "github_list_watches",
		route: github,
		path: "watches",
		args: {},
		payload: { action: "list" },
		reply: { watches: [watch] },
	},
	{
		name: "github_update_watch",
		route: github,
		path: "watches",
		args: { action: "poll", ...watch },
		reply: { watches: [watch] },
	},
	{
		name: "herdr_targets",
		route: herdrRead,
		path: "targets",
		args: { machine: "server", workspace: "/repo", include_all: true },
		reply: { machines: [], targets: [] },
	},
	{
		name: "herdr_delegate",
		route: herdrDelegate,
		path: "delegate",
		args: {
			request: "task-1",
			target: "core:t1",
			machine: "server",
			workspace: "/repo",
			task: "Review changes",
		},
		reply: {
			replay: false,
			job: { id: "job-" + "a".repeat(32), request: "task-1", state: "sent" },
		},
		expected: {
			request: "task-1",
			status: "accepted",
			reason: "dispatched",
			persisted: true,
			retry: false,
			replay: false,
			job: { id: "job-" + "a".repeat(32), request: "task-1", state: "sent" },
			next: "Wait for herdr.activity, then call herdr_result with job.id. Do not poll or resubmit.",
		},
	},
];

test("direct owner actions preserve relay credentials, payloads and full results in both modes", async (t) => {
	const calls: unknown[] = [];
	let reply: object;
	t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
		calls.push([
			url.href,
			init.method,
			new Headers(init.headers).get("authorization"),
			JSON.parse(String(init.body)),
		]);
		return Response.json(reply);
	});
	for (const fixture of fixtures) {
		const {
			name,
			args,
			route: [base, token],
			path,
			payload,
		} = fixture;
		reply = fixture.reply;
		for (const mode of ["owner-actions", "combined"]) {
			const handler = mode === "combined" ? hosted : site;
			const response = await handler.fetch(call(name, args), {
				...env,
				DOT_SITE_MODE: mode,
			});
			const { result } = JSON.parse(await response.text());
			assert.deepEqual(
				calls.splice(0),
				[[`${base}/${path}`, "POST", `Bearer ${token}`, payload ?? args]],
				name,
			);
			assert.equal(result.isError, false, name);
			assert.deepEqual(
				JSON.parse(result.content[0].text),
				fixture.expected ?? reply,
				name,
			);
		}
	}
});

test("owner identity and trusted direct invocation are both required before relay access", async (t) => {
	const relay = t.mock.method(globalThis, "fetch", async () =>
		Response.json({}),
	);
	for (const { name, args } of fixtures) {
		assert.equal(
			(await hosted.fetch(call(name, args, "other@example.org"), env)).status,
			403,
		);
		const wake = request("tools/call", { name, arguments: args, direct: true });
		assert.equal((await hosted.fetch(wake, env)).status, 403, name);
		assert.equal((await site.fetch(call(name, args), env)).status, 403, name);
		const forged = call(name, { ...args, owner: true, direct: true });
		const response = await hosted.fetch(forged, env);
		assert.equal(JSON.parse(await response.text()).result.isError, true, name);
		assert.equal(relay.mock.callCount(), 0, name);
	}
});

test("relay refusals fail without leaking relay details or retrying", async (t) => {
	const relay = t.mock.method(globalThis, "fetch", async () =>
		Response.json({ error: "private refusal" }, { status: 403 }),
	);
	for (const { name, args } of fixtures) {
		const response = await hosted.fetch(call(name, args), env);
		const body = await response.text();
		assert.equal(JSON.parse(body).result.isError, true, name);
		assert.doesNotMatch(body, /private refusal/);
		assert.equal(relay.mock.callCount(), 1, name);
		relay.mock.resetCalls();
	}
});
