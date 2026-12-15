import assert from "node:assert/strict";
import test from "node:test";
import { handle } from "./rpc.ts";
import type { PluginEnv } from "./relay.ts";

const env = {
	DOT_OWNER_ID: "owner",
	DOT_HERDR_URL: "https://events.example.org",
	DOT_HERDR_TOKEN: "e".repeat(64),
	DOT_HERDR_GATEWAY_URL: "https://bridge.example.org/mcp/agents",
	DOT_HERDR_READ_TOKEN: "r".repeat(64),
	DOT_HERDR_DELEGATE_TOKEN: "d".repeat(64),
};

async function rpc(method: string, params = {}, config: PluginEnv = env) {
	return JSON.stringify(
		await handle({ jsonrpc: "2.0", id: 1, method, params }, config),
	);
}

test("Herdr discovery isolates read vs write tokens", async () => {
	const list = async (config: PluginEnv) => {
		const text = await rpc("tools/list", {}, config);
		for (const token of [
			env.DOT_HERDR_TOKEN,
			env.DOT_HERDR_READ_TOKEN,
			env.DOT_HERDR_DELEGATE_TOKEN,
		])
			assert.ok(!text.includes(token));
		return JSON.parse(text).result.tools as {
			name: string;
			annotations: { readOnlyHint: boolean };
		}[];
	};
	const names = (await list(env)).map((t) => t.name);
	assert.ok(names.includes("herdr_delegate") && names.includes("herdr_result"));
	assert.equal(new Set(names).size, names.length);
	const readOnly = await list({
		...env,
		DOT_HERDR_DELEGATE_TOKEN: undefined,
	});
	assert.ok(
		readOnly.length > 0 && readOnly.every((t) => t.annotations.readOnlyHint),
	);
	const writeOnly = await list({
		...env,
		DOT_HERDR_READ_TOKEN: undefined,
	});
	assert.ok(
		writeOnly.length > 0 && writeOnly.every((t) => !t.annotations.readOnlyHint),
	);
});

test("plugin routes subscriptions and exact jobs with separate credentials", async (t) => {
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
	await rpc(
		"tools/call",
		{ ...dispatch, arguments: { ...task, target: "worker" } },
		env,
	);
	await rpc(
		"tools/call",
		{ ...dispatch, arguments: { ...task, command: "send" } },
		env,
	);
	assert.deepEqual(calls, []);
	const call = async (name: string, args: object, config: PluginEnv = env) =>
		JSON.parse(await rpc("tools/call", { name, arguments: args }, config))
			.result;
	const page = {
		id: "job-" + "a".repeat(32),
		offset: 12,
		request: task.request,
	};
	assert.equal((await call("herdr_targets", {}, env)).isError, false);
	const unconfirmed = await call(dispatch.name, task, env);
	assert.equal(unconfirmed.isError, true);
	assert.deepEqual(JSON.parse(unconfirmed.content[0].text), {
		request: "review",
		status: "unconfirmed",
		reason: "bridge_offline",
		persisted: false,
		retry: false,
		next: "Tell the user: assignment unconfirmed. Check herdr_result by request when the bridge returns. Recover later only with same request key and identical arguments. Never switch targets.",
	});
	assert.equal((await call("herdr_result", page, env)).isError, false);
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
