// Receive signed wacli sync events on loopback, separately from the relay.
import { createHmac } from "node:crypto";
import { mkdirSync } from "node:fs";
import { localPost } from "./delivery.ts";
import { listen } from "./loopback.ts";
import { env } from "node:process";
import { equal, parse, Queue, record, type Data } from "./protocol.ts";
import {
	echoKey,
	readState,
	recentSends,
	replyKey,
	runWacli,
	saveState,
	stateDir,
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

function quoted(jid: string, quote: unknown, text: string) {
	if (
		env.DOT_WA_QUOTED_REPLIES !== "1" ||
		jid.endsWith("@bot") ||
		typeof quote !== "string" ||
		!quote ||
		!text.trim()
	)
		return false;
	const target = replyKey(jid, quote);
	const now = Date.now() / 1000;
	return recentSends().some(
		([time, , reply]) => reply === target && now >= time && now - time <= 1800,
	);
}

async function trigger(message: Data) {
	if (message.EventType != null && message.EventType !== "message") return;
	const jid = message.Chat;
	if (!supported(jid)) return;
	const text = message.Text || (record(message.Media) && message.Media.Caption);
	if (typeof text !== "string") return;
	const words =
		jid === env.DOT_WA_BOT_JID
			? [env.DOT_WA_BOT_PHRASE ?? ""]
			: (env.DOT_WA_WAKE_WORDS ?? "").split(",");
	if (
		!words.some((word) => matches(text, word.trim())) &&
		!quoted(jid, message.ReplyToID, text)
	)
		return;
	if (message.FromMe) {
		const key = echoKey(text);
		if (recentSends().some(([, echo]) => echo === key)) return;
	}
	const wake = {
		event: "whatsapp_wake",
		chat_jid: jid,
		from_me: message.FromMe,
		trigger: { id: message.ID, time: message.Timestamp, text },
	};
	const { id } = validate({ ...wake, recent_messages: [] });
	const state = readState("state");
	const seen =
		state === undefined ? [] : record(state) ? state.seen : undefined;
	if (!Array.isArray(seen)) throw new TypeError("invalid wake history");
	if (seen.includes(id)) return;
	const recent_messages = env.DOT_WA_CONTEXT === "1" ? await recent(jid) : [];
	saveState("state", {
		chat: { [jid]: Date.now() / 1000 },
		seen: [...seen, id].slice(-500),
	});
	return { ...wake, recent_messages };
}

async function handoff(raw: Buffer, key: string) {
	try {
		const payload = await trigger(parse(raw));
		if (!payload) return;
		const port = Number(env.DOT_RELAY_PORT ?? 8796);
		const { status } = await localPost(
			port,
			"/internal/whatsapp/wake",
			key,
			payload,
			30000,
		);
		console.error("wake handoff status", status);
	} catch {
		// Never log the event body or credentials.
		console.error("wake handoff failed");
	}
}

function main() {
	process.umask(0o077);
	const secret = env.DOT_WA_WEBHOOK_SECRET;
	const key = env.DOT_WHATSAPP_KEY;
	if (!secret || [...secret].length < 32)
		throw new Error(
			"DOT_WA_WEBHOOK_SECRET must contain at least 32 characters",
		);
	if (!key || [...key].length < 32)
		throw new Error("DOT_WHATSAPP_KEY must contain at least 32 characters");
	if (secret === key) throw new Error("Use distinct wacli and relay secrets");
	if (!env.WACLI_STORE_DIR)
		throw new Error("Set WACLI_STORE_DIR to the linked WhatsApp store");
	if (!env.DOT_WA_WAKE_WORDS?.trim()) throw new Error("Set DOT_WA_WAKE_WORDS");
	if (env.DOT_WA_BOT_JID && !env.DOT_WA_BOT_PHRASE)
		throw new Error("Set a separate DOT_WA_BOT_PHRASE");
	mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
	// Serialize context reads, state replacement and forwarding in event order.
	const queue = new Queue();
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
			// Acknowledge before processing. The stream cannot replay an ambiguous send.
			setImmediate(() => void queue.run(() => handoff(raw, key)));
			return [204, {}];
		},
		400,
	).setTimeout(10000);
}

if (process.argv[1] === import.meta.filename) main();
