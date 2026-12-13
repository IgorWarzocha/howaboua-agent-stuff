import assert from "node:assert/strict";
import test from "node:test";
import site, { type SiteEnv } from "./site.ts";

const env = {
	DOT_OWNER_EMAIL: "owner@example.org",
	DOT_HERDR_URL: "https://events.example.org",
	DOT_HERDR_TOKEN: "e".repeat(64),
	DOT_HERDR_GATEWAY_URL: "https://bridge.example.org/mcp/agents",
	DOT_HERDR_READ_TOKEN: "r".repeat(64),
	DOT_HERDR_DELEGATE_TOKEN: "d".repeat(64),
};

function rpc(
	method: string,
	params = {},
	config: SiteEnv = env,
	email = env.DOT_OWNER_EMAIL,
) {
	return site.fetch(
		new Request("https://site.example.org/mcp", {
			method: "POST",
			headers: {
				"oai-authenticated-user-id": "owner",
				"oai-authenticated-user-email": email,
			},
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
		}),
		config,
	);
}

test("Herdr discovery separates subscription, read and dispatch authority", async () => {
	const list = async (config: SiteEnv) => {
		const text = await (await rpc("tools/list", {}, config)).text();
		for (const token of [
			env.DOT_HERDR_TOKEN,
			env.DOT_HERDR_READ_TOKEN,
			env.DOT_HERDR_DELEGATE_TOKEN,
		])
			assert.ok(!text.includes(token));
		return JSON.parse(text).result.tools.map(
			({ name }: { name: string }) => name,
		);
	};
	assert.deepEqual(await list(env), [
		"herdr_targets",
		"herdr_result",
		"herdr_delegate",
	]);
	assert.deepEqual(
		await list({ ...env, DOT_HERDR_DELEGATE_TOKEN: undefined }),
		["herdr_targets", "herdr_result"],
	);
	assert.deepEqual(await list({ ...env, DOT_HERDR_READ_TOKEN: undefined }), []);
	assert.deepEqual(await list({ ...env, DOT_SITE_MODE: "owner-actions" }), []);
});

test("owner-only tools route exact jobs without dispatching on events or replaying a timeout", async (t) => {
	const calls: unknown[] = [];
	t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
		calls.push([
			url.href,
			new Headers(init.headers).get("authorization"),
			JSON.parse(String(init.body)),
		]);
		if (url.pathname.endsWith("/delegate")) throw Error("timeout");
		return Response.json({ available: false });
	});
	const task = {
		request: "review",
		target: "core:t1",
		workspace: "/project",
		task: "Review",
	};
	const dispatch = { name: "herdr_delegate", arguments: task };
	assert.equal(
		(await rpc("tools/call", dispatch, env, "other@example.org")).status,
		403,
	);
	await rpc("events/subscribe", {
		name: "herdr.activity",
		arguments: {},
		delivery: {
			mode: "webhook",
			url: "https://callback.example.org",
			secret: "whsec_test",
		},
	});
	assert.deepEqual(calls.splice(0), [
		[
			env.DOT_HERDR_URL + "/subscribe",
			"Bearer " + env.DOT_HERDR_TOKEN,
			{
				owner: "owner",
				url: "https://callback.example.org",
				secret: "whsec_test",
			},
		],
	]);
	await rpc("tools/call", {
		...dispatch,
		arguments: { ...task, target: "worker" },
	});
	await rpc("tools/call", {
		...dispatch,
		arguments: { ...task, command: "send" },
	});
	assert.deepEqual(calls, []);
	const call = async (name: string, args: object) =>
		JSON.parse(
			await (await rpc("tools/call", { name, arguments: args })).text(),
		).result;
	const page = {
		id: "job-" + "a".repeat(32),
		offset: 12,
		request: task.request,
	};
	assert.equal((await call("herdr_targets", {})).isError, false);
	assert.equal((await call(dispatch.name, task)).isError, true);
	assert.equal((await call("herdr_result", page)).isError, false);
	assert.deepEqual(calls, [
		[
			env.DOT_HERDR_GATEWAY_URL + "/targets",
			"Bearer " + env.DOT_HERDR_READ_TOKEN,
			{},
		],
		[
			env.DOT_HERDR_GATEWAY_URL + "/delegate",
			"Bearer " + env.DOT_HERDR_DELEGATE_TOKEN,
			task,
		],
		[
			env.DOT_HERDR_GATEWAY_URL + "/result",
			"Bearer " + env.DOT_HERDR_READ_TOKEN,
			page,
		],
	]);
});
