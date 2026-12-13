import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { OutboxDB } from "./outbox.ts";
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

test("Herdr discovery isolates read vs write tokens and keeps owner tools off the event Site", async () => {
	const list = async (config: SiteEnv) => {
		const text = await (await rpc("tools/list", {}, config)).text();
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
	// Event Site exposes only herdr_result even when DOT_HERDR_DELEGATE_TOKEN is configured.
	assert.deepEqual(
		(await list(env)).map((t) => t.name),
		["herdr_result"],
	);
	assert.deepEqual(await list({ ...env, DOT_HERDR_READ_TOKEN: undefined }), []);
	// Omitting delegate token on owner-actions exposes read-only tools only.
	const readOnly = await list({
		...env,
		DOT_SITE_MODE: "owner-actions",
		DOT_HERDR_DELEGATE_TOKEN: undefined,
	});
	assert.ok(
		readOnly.length > 0 && readOnly.every((t) => t.annotations.readOnlyHint),
	);
	// Omitting read token on owner-actions exposes write tools only.
	const writeOnly = await list({
		...env,
		DOT_SITE_MODE: "owner-actions",
		DOT_HERDR_READ_TOKEN: undefined,
	});
	assert.ok(
		writeOnly.length > 0 && writeOnly.every((t) => !t.annotations.readOnlyHint),
	);
});

test("owner-only tools route exact jobs without exposing dispatch on the event Site", async (t) => {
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
	const ownerEnv: SiteEnv = { ...env, DOT_SITE_MODE: "owner-actions" };
	const task = {
		request: "review",
		target: "core:t1",
		workspace: "/project",
		task: "Review",
	};
	const dispatch = { name: "herdr_delegate", arguments: task };
	assert.equal(
		(await rpc("tools/call", dispatch, ownerEnv, "other@example.org")).status,
		403,
	);
	// Event Site rejects delegation, spawn, close, cancel, jobs, read and target discovery even when tokens are present.
	for (const blocked of [
		dispatch,
		{ name: "herdr_targets", arguments: {} },
		{ name: "herdr_read", arguments: { target: "core:t1" } },
		{ name: "herdr_jobs", arguments: {} },
		{ name: "herdr_cancel", arguments: { request: "review" } },
		{
			name: "herdr_spawn",
			arguments: { program: "pi", workspace: "/project" },
		},
		{ name: "herdr_close", arguments: { target: "core:t1" } },
	]) {
		assert.equal(
			JSON.parse(await (await rpc("tools/call", blocked, env)).text()).result
				.isError,
			true,
			blocked.name,
		);
	}
	assert.deepEqual(calls, []);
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
		ownerEnv,
	);
	await rpc(
		"tools/call",
		{ ...dispatch, arguments: { ...task, command: "send" } },
		ownerEnv,
	);
	assert.deepEqual(calls, []);
	const call = async (name: string, args: object, config: SiteEnv = env) =>
		JSON.parse(
			await (await rpc("tools/call", { name, arguments: args }, config)).text(),
		).result;
	const page = {
		id: "job-" + "a".repeat(32),
		offset: 12,
		request: task.request,
	};
	assert.equal((await call("herdr_targets", {}, ownerEnv)).isError, false);
	const unconfirmed = await call(dispatch.name, task, ownerEnv);
	assert.equal(unconfirmed.isError, true);
	assert.deepEqual(JSON.parse(unconfirmed.content[0].text), {
		request: "review",
		status: "unconfirmed",
		reason: "bridge_offline",
		persisted: false,
		retry: false,
		next: "Inform the user that the server is offline and no cloud outbox is configured. Recover later only with the same request key and identical arguments; never switch targets.",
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

function memoryOutbox(): OutboxDB {
	const db = new DatabaseSync(":memory:");
	return {
		prepare(sql: string) {
			const stmt = db.prepare(sql);
			let params: unknown[] = [];
			const bound = {
				bind(...values: unknown[]) {
					params = values;
					return bound;
				},
				async run() {
					const info = stmt.run(...(params as never[]));
					return { meta: { changes: Number(info.changes) } };
				},
				async first<T>() {
					const row = stmt.get(...(params as never[]));
					return (row as T | undefined) ?? null;
				},
			};
			return bound;
		},
	};
}

test("herdr_delegate returns structured responses for cloud offline queue, local busy queue and terminal refusals", async (t) => {
	const outbox = memoryOutbox();
	const ownerEnv: SiteEnv = {
		...env,
		DOT_SITE_MODE: "owner-actions",
		HERDR_OUTBOX: outbox,
	};
	let mode: "offline" | "busy" | "sent" | "blocked" | "unauthorized" =
		"offline";
	const attempts: string[] = [];
	const jobId = "job-" + "c".repeat(32);
	t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
		const body = JSON.parse(String(init.body));
		attempts.push(url.pathname + ":" + (body.request ?? ""));
		if (url.pathname.endsWith("/targets"))
			return Response.json({ machines: [], targets: [] });
		if (mode === "offline") throw Error("ECONNREFUSED");
		if (mode === "unauthorized") return new Response("{}", { status: 401 });
		if (mode === "blocked")
			return Response.json({ error: "target_blocked" }, { status: 400 });
		if (mode === "busy") {
			return Response.json({
				replay: false,
				job: { id: jobId, request: body.request, state: "queued" },
			});
		}
		return Response.json({
			replay: false,
			job: { id: jobId, request: body.request, state: "sent" },
		});
	});

	const pendingBg: Promise<unknown>[] = [];
	const background = {
		waitUntil(work: Promise<unknown>) {
			pendingBg.push(work);
		},
	};
	const call = async (name: string, args: object) => {
		const res = await site.fetch(
			new Request("https://site.example.org/mcp", {
				method: "POST",
				headers: {
					"oai-authenticated-user-id": "owner",
					"oai-authenticated-user-email": env.DOT_OWNER_EMAIL,
				},
				body: JSON.stringify({
					jsonrpc: "2.0",
					id: 1,
					method: "tools/call",
					params: { name, arguments: args },
				}),
			}),
			ownerEnv,
			background,
		);
		const parsed = JSON.parse(await res.text()).result;
		return {
			isError: parsed.isError,
			body: JSON.parse(parsed.content[0].text),
		};
	};

	const task = {
		request: "offline-1",
		target: "core:t1",
		workspace: "/repo",
		task: "Check logs",
	};

	// 1. Bridge offline -> persisted in cloud outbox, no redundant background drain.
	const queued = await call("herdr_delegate", task);
	assert.equal(queued.isError, false);
	assert.equal(queued.body.status, "queued");
	assert.equal(queued.body.reason, "bridge_offline");
	assert.equal(queued.body.persisted, true);
	assert.equal(queued.body.retry, false);
	assert.match(queued.body.next, /server is offline/i);
	assert.equal(typeof queued.body.expiresAt, "string");
	assert.equal(pendingBg.length, 0);

	// 2. Conflicting arguments with same request key -> structured rejection.
	const conflict = await call("herdr_delegate", {
		...task,
		task: "Different task",
	});
	assert.equal(conflict.isError, true);
	assert.equal(conflict.body.status, "rejected");
	assert.equal(conflict.body.reason, "request_conflict");
	assert.equal(conflict.body.persisted, false);
	assert.equal(conflict.body.retry, false);

	// 3. Bridge returns online (agent busy) -> identical request retries and hands off to local queue.
	mode = "busy";
	const handedOff = await call("herdr_delegate", task);
	assert.equal(handedOff.isError, false);
	assert.equal(handedOff.body.status, "queued");
	assert.equal(handedOff.body.reason, "agent_busy");
	assert.equal(handedOff.body.persisted, true);
	assert.equal(handedOff.body.retry, false);
	assert.equal(handedOff.body.job.id, jobId);
	await Promise.all(pendingBg.splice(0));

	// 4. Repeat call after acceptance returns cached receipt without calling bridge again.
	const beforeReplay = attempts.length;
	const replayed = await call("herdr_delegate", task);
	assert.equal(attempts.length, beforeReplay);
	assert.equal(replayed.isError, false);
	assert.equal(replayed.body.status, "queued");
	assert.equal(replayed.body.reason, "agent_busy");
	assert.equal(replayed.body.replay, true);
	assert.equal(replayed.body.job.id, jobId);

	// 5. Terminal refusal (target_blocked) -> structured rejection, persisted=false, cached on repeat.
	mode = "blocked";
	const blocked = await call("herdr_delegate", { ...task, request: "blk-1" });
	assert.equal(blocked.isError, true);
	assert.equal(blocked.body.status, "rejected");
	assert.equal(blocked.body.reason, "target_blocked");
	assert.equal(blocked.body.persisted, false);
	assert.equal(blocked.body.retry, false);
	const blockedRepeat = await call("herdr_delegate", {
		...task,
		request: "blk-1",
	});
	assert.equal(blockedRepeat.isError, true);
	assert.equal(blockedRepeat.body.reason, "target_blocked");

	// 6. Unauthorized gateway key -> structured bridge_unauthorized rejection.
	mode = "unauthorized";
	const unauth = await call("herdr_delegate", { ...task, request: "auth-1" });
	assert.equal(unauth.isError, true);
	assert.equal(unauth.body.status, "rejected");
	assert.equal(unauth.body.reason, "bridge_unauthorized");
	assert.equal(unauth.body.persisted, false);
	assert.equal(unauth.body.retry, false);
});
