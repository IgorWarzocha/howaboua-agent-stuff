import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { Registry, SlotOccupied, openDatabase } from "../registry.ts";
import { CallbackStore } from "../callbacks.ts";
import { Reservation, RoomPostStore } from "../room-posts.ts";
import { dotActivation } from "../connectors/dot.ts";
import { decideForward } from "../hops.ts";
import { mentionsBot } from "../mentions.ts";
import { planWake } from "../routing.ts";

const now = new Date("2026-01-01Z");
function pathFor(t: TestContext) {
	const dir = mkdtempSync(join(tmpdir(), "discord-test-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	return join(dir, "links");
}
function registry(t: TestContext, clock?: () => Date) {
	const db = openDatabase(":memory:");
	t.after(() => db.close());
	return new Registry(db, clock);
}
test("tags use sender links but replies keep the chain owner", (t) => {
	const r = registry(t);
	r.upsert("100", "dot", "dot", {});
	r.upsert("200", null, "webhook", {});
	r.upsert("200", "dot", "dot", {});
	const owner = { linkId: r.listLinks("100")[0].id, username: "Ada" };
	const parent = {
		messageId: "2",
		channelId: "8",
		rootMessageId: "1",
		hop: 0,
		owner,
		isAgent: true,
	};
	function wake(authorId: string, content: string) {
		return planWake(
			r,
			{
				id: "3",
				authorId,
				authorName: "Sam",
				content,
				createdAt: now,
				jumpUrl: "",
			},
			{
				botId: "42",
				tagged: mentionsBot(content, "42"),
				human: true,
				parent,
				rootId: "1",
				hop: 1,
			},
		);
	}
	for (const [text, label] of [
		["@bot dot hello", "dot"],
		["<@42> hello", null],
	] as const) {
		const w = wake("200", text);
		assert(w && "producer" in w);
		assert.equal(
			w.producer.linkId,
			r.listLinks("200").find((l) => l.label === label)!.id,
		);
		assert.deepEqual(w.owner, owner);
	}
	const missing = wake("300", "@bot dot hello");
	assert(missing && "handoff" in missing && missing.handoff === "none");
	const reply = wake("300", "continue");
	assert(reply && "producer" in reply);
	assert.deepEqual(reply.producer, owner);
});
test("Dot activation cannot choose another user or resurrect a link", async (t) => {
	const r = registry(t);
	const pairing_id = r.reservePairing("100", "dot", 600);
	const token = "a".repeat(64);
	const activate = dotActivation(r, {
		token,
		setupUrl: "https://example.org/setup",
		relayPort: 1,
		activationPort: 2,
	});
	const claim = async (extra = {}, auth = "Bearer " + token) =>
		(
			await activate(
				"/internal/dot/activate",
				Buffer.from(JSON.stringify({ pairing_id, ...extra })),
				auth,
			)
		).status;
	assert.equal(await claim({}, "Bearer wrong"), 401);
	assert.equal(await claim({ discord_user_id: "200" }), 400);
	assert.equal(r.listLinks("100").length + r.listLinks("200").length, 0);
	assert.equal(await claim(), 200);
	assert.equal(await claim(), 200);
	const [link] = r.listLinks("100");
	assert.equal(link.label, "dot");
	assert.equal(link.config.discord_user_id, "100");
	assert(r.deleteLabel("100", "dot"));
	assert.equal(await claim(), 404);
});
test("stale pairing never replaces a default", (t) => {
	let time = now;
	const r = registry(t, () => time);
	const reserve = () => r.reservePairing("100", null, 600);
	const first = reserve(),
		second = reserve();
	assert(!r.activatePairing(first, "dot"));
	time = new Date(+now + 600000);
	assert(!r.activatePairing(second, "dot"));
	const pending = reserve();
	r.upsert("100", null, "webhook", {});
	assert(!r.activatePairing(pending, "dot"));
	assert.throws(reserve, SlotOccupied);
	assert.equal(r.listLinks("100")[0].connectorType, "webhook");
});
test("callback budget and expiry survive restart", (t) => {
	const path = pathFor(t);
	let db = openDatabase(path);
	try {
		const store = new CallbackStore(db);
		const { token, expiresAt } = store.issue({
			channelId: "8",
			messageId: "2",
			userId: "100",
			username: "Ada",
			rootMessageId: "1",
			hop: 0,
			maxPosts: 1,
			ttlHours: 1,
			now,
		});
		assert.equal(expiresAt?.getTime(), +now + 3600000);
		store.takePost(token, now);
		db.close();
		db = openDatabase(path);
		const next = new CallbackStore(db);
		assert.throws(() => next.takePost(token, now), /budget/);
		assert.equal(next.peek(token, now).messageId, "2");
		assert.throws(() => next.peek(token, new Date(+now + 3600000)), /expired/);
	} finally {
		db.close();
	}
});
test("concurrent posts have one winner and uncertain sends stay sealed", async (t) => {
	const path = pathFor(t),
		key = { tokenHash: "grant", room: "8", requestId: "job" };
	// Production opens the database once. Race reservations, not SQLite's first WAL migration.
	openDatabase(path).close();
	const start = new Int32Array(new SharedArrayBuffer(4));
	function attempt() {
		return new Promise((resolve, reject) => {
			const worker = new Worker(new URL("./reserve.ts", import.meta.url), {
				workerData: { path, key, start },
			});
			let result: unknown;
			worker.once("message", (value) => {
				result = value;
			});
			worker.once("error", reject);
			worker.once("exit", (code) =>
				code ? reject(Error("writer failed")) : resolve(result),
			);
		});
	}
	assert.deepEqual(
		new Set(await Promise.all([attempt(), attempt()])),
		new Set([Reservation.RESERVED, Reservation.UNRESOLVED]),
	);
	const db = openDatabase(path);
	try {
		const store = new RoomPostStore(db);
		assert.equal(store.reserve(key, "payload"), Reservation.UNRESOLVED);
		assert.equal(store.reserve(key, "different"), Reservation.MISMATCH);
		const receipt = { id: "9", url: "https://discord.com/channels/7/8/9" };
		store.complete(key, receipt);
		assert.deepEqual(store.reserve(key, "payload"), receipt);
	} finally {
		db.close();
	}
});
test("bot loops stop even for allowlisted senders", () => {
	const forwards = (authorId: string, hop: number) =>
		decideForward({
			authorId,
			authorIsBot: true,
			isWebhook: false,
			bridgeUserId: "1",
			allowlist: new Set(["1", "2"]),
			parent: { messageId: "5", channelId: "8", rootMessageId: "4", hop },
			triggerMessageId: "6",
			maxHops: 3,
		}).forward;
	assert(forwards("2", 2));
	assert(!forwards("2", 3));
	assert(!forwards("1", 0));
	assert(!forwards("3", 0));
});
