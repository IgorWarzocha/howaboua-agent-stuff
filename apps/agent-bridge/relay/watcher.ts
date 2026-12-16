// Receive signed wacli sync events on loopback, separately from the relay.
import { createHmac } from "node:crypto";
import { chatOptIns, type Chats } from "./whatsapp-config.ts";
import { PendingWakes, wakeStore } from "./wake-store.ts";
import type { WakeWords } from "../shared/wake-words.ts";
import { localPost } from "./delivery.ts";
import { listen } from "./loopback.ts";
import { env } from "node:process";
import { equal, parse, record, type Data } from "./protocol.ts";
import {
	echoKey,
	readState,
	recentSends,
	replyKey,
	runWacli,
	supported,
	validate,
} from "./whatsapp.ts";

function matches(text: string, phrase: string) {
	return (
		!!phrase &&
		new RegExp(
			`(?<![\\p{L}\\p{N}_])${RegExp.escape(phrase)}(?![\\p{L}\\p{N}_])`,
			"iu",
		).test(text)
	);
}

async function recent(jid: string) {
	try {
		const data = await runWacli(
			"--read-only",
			"messages",
			"list",
			`--chat=${jid}`,
			"--limit",
			"7",
		);
		if (!Array.isArray(data.messages)) return [];
		const rows = [];
		for (const row of data.messages) {
			if (!record(row) || row.ChatJID !== jid) continue;
			if (typeof row.Timestamp !== "string" || typeof row.FromMe !== "boolean")
				return [];
			rows.push({
				time: row.Timestamp,
				from_me: row.FromMe,
				text: row.Text || row.DisplayText || "",
			});
		}
		return rows.sort((a, b) =>
			a.time < b.time ? -1 : a.time > b.time ? 1 : 0,
		);
	} catch {
		return [];
	}
}

function quoted(jid: string, quote: unknown) {
	if (
		(env.DOT_WA_QUOTED_REPLIES ?? "1") !== "1" ||
		jid.endsWith("@bot") ||
		typeof quote !== "string" ||
		!quote
	)
		return;
	const target = replyKey(jid, quote);
	const now = Date.now() / 1000;
	const receipt = recentSends().find(
		([time, , reply]) => reply === target && now >= time && now - time <= 1800,
	);
	if (receipt) return receipt[3] ?? "dot";
}

export function enqueue(
	message: Data,
	chats: Chats,
	words: WakeWords,
	pending: PendingWakes,
) {
	if (message.EventType != null && message.EventType !== "message") return;
	const jid = message.Chat;
	if (!supported(jid)) return;
	const chat = chats.get(jid);
	if (chats.size && !chat) return;
	const text = message.Text || (record(message.Media) && message.Media.Caption);
	if (typeof text !== "string" || !text.trim()) return;
	if (message.FromMe) {
		const key = echoKey(text);
		const sent =
			typeof message.ID === "string" ? replyKey(jid, message.ID) : "";
		if (recentSends().some(([, echo, reply]) => echo === key || reply === sent))
			return;
	}
	const legacy = jid.endsWith("@bot")
		? [env.DOT_WA_BOT_PHRASE ?? ""]
		: (env.DOT_WA_WAKE_WORDS ?? "").split(",");
	const follow = quoted(jid, message.ReplyToID);
	const matchesAgent = [...(chat?.agents ?? ["dot"])].filter(
		(name) =>
			name === follow ||
			(name === "dot" && legacy.some((word) => matches(text, word.trim()))) ||
			(chat && !jid.endsWith("@bot") && words.matches(name, chat.name, text)),
	);
	if (matchesAgent.length !== 1) return;
	const agent = matchesAgent[0];
	const wake = {
		event: "whatsapp_wake",
		agent,
		chat_jid: jid,
		from_me: message.FromMe,
		trigger: { id: message.ID, time: message.Timestamp, text },
		recent_messages: [],
	};
	const { id, stamp, entry } = validate(wake);
	wake.trigger.text = entry.text;
	const state = readState("state");
	const seen =
		state === undefined ? [] : record(state) ? state.seen : undefined;
	if (!Array.isArray(seen)) throw new TypeError("invalid wake history");
	if (seen.includes(id)) return;
	pending.add(id, wake, stamp);
}

async function drain(pending: PendingWakes, key: string) {
	for (let row = pending.next(); row; row = pending.next()) {
		const { payload, id } = row;
		if (env.DOT_WA_CONTEXT === "1" && supported(payload.chat_jid)) {
			payload.recent_messages = await recent(payload.chat_jid);
			try {
				payload.recent_messages = validate(payload).context;
			} catch {
				payload.recent_messages = [];
			}
		}
		const { status } = await localPost(
			Number(env.DOT_RELAY_PORT ?? 8796),
			"/internal/whatsapp/wake",
			key,
			payload,
			30000,
		).catch(() => ({ status: 502 }));
		if (status === 200 || status === 400 || status === 403 || status === 410)
			pending.finish(id);
		if (status !== 200) console.error("wake handoff status", status);
	}
}

function main() {
	process.umask(0o077);
	const secret = env.DOT_WA_WEBHOOK_SECRET;
	const key = env.DOT_WHATSAPP_KEY ?? "";
	if (!secret || [...secret].length < 32)
		throw new Error(
			"DOT_WA_WEBHOOK_SECRET must contain at least 32 characters",
		);
	if (!key || [...key].length < 32)
		throw new Error("DOT_WHATSAPP_KEY must contain at least 32 characters");
	if (secret === key) throw new Error("Use distinct wacli and relay secrets");
	if (!env.WACLI_STORE_DIR)
		throw new Error("Set WACLI_STORE_DIR to the linked WhatsApp store");
	const chats = chatOptIns(env);
	if (!chats.size && !env.DOT_WA_WAKE_WORDS?.trim())
		throw new Error("Set DOT_WA_WAKE_WORDS or DOT_WA_CHATS");
	if (env.DOT_WA_BOT_JID && !env.DOT_WA_BOT_PHRASE)
		throw new Error("Set a separate DOT_WA_BOT_PHRASE");
	const { db, words } = wakeStore();
	const pending = new PendingWakes(db);
	let running = false;
	function replay() {
		if (running) return;
		running = true;
		void drain(pending, key)
			.catch(() => console.error("wake handoff failed"))
			.finally(() => {
				running = false;
			});
	}
	replay();
	setInterval(replay, 5000).unref();
	listen(
		Number(env.DOT_WA_PORT ?? 47991),
		(path, headers, raw) => {
			if (path !== "/") return [400, {}];
			const expected = createHmac("sha256", secret).update(raw).digest("hex");
			const signature = headers["x-wacli-signature"];
			if (
				typeof signature !== "string" ||
				!equal(expected, signature.replace(/^sha256=/, ""))
			)
				return [401, {}];
			try {
				enqueue(parse(raw), chats, words, pending);
			} catch (error) {
				console.error("wake intake failed");
				return [
					error instanceof TypeError || error instanceof SyntaxError
						? 400
						: 503,
					{},
				];
			}
			setImmediate(replay);
			return [204, {}];
		},
		400,
	).setTimeout(10000);
}

if (process.argv[1] === import.meta.filename) main();
