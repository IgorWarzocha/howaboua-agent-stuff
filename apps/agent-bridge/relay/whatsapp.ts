import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

import { record, type Data } from "./protocol.ts";

const execute = promisify(execFile);
const privateDetails =
	/(?<![\p{L}\p{N}_.:-])[\p{L}\p{N}_.:-]+@(?:s\.whatsapp\.net|g\.us|lid|bot|broadcast|newsletter)(?![\p{L}\p{N}_])|@?\+?\p{Nd}(?:[ ().-]*\p{Nd}){6,}/giu;
const timestamp =
	/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.(\d+))?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

export function supported(
	jid: unknown,
	env: NodeJS.ProcessEnv = process.env,
): jid is string {
	return (
		typeof jid === "string" &&
		(/^\d{5,24}@(s\.whatsapp\.net|g\.us|lid)$/.test(jid) ||
			(jid === env.DOT_WA_BOT_JID && /^\d{5,24}@bot$/.test(jid)))
	);
}

export function stateDir() {
	const dir = process.env.DOT_WA_STATE_DIR;
	if (!dir) throw new Error("Set DOT_WA_STATE_DIR");
	return dir;
}

type StateName = "state" | "sent";
const stateCache = new Map<
	string,
	{ mtimeMs: number; size: number; ino: number; value: unknown }
>();

export function readState(name: StateName): unknown {
	const path = join(stateDir(), `${name}.json`);
	let meta;
	try {
		meta = statSync(path);
	} catch (error) {
		if (error instanceof Error && "code" in error && error.code === "ENOENT") {
			stateCache.delete(path);
			return undefined;
		}
		throw error;
	}
	const cached = stateCache.get(path);
	if (
		cached &&
		cached.mtimeMs === meta.mtimeMs &&
		cached.size === meta.size &&
		cached.ino === meta.ino
	) {
		return structuredClone(cached.value);
	}
	const value: unknown = JSON.parse(readFileSync(path, "utf8"));
	stateCache.set(path, {
		mtimeMs: meta.mtimeMs,
		size: meta.size,
		ino: meta.ino,
		value,
	});
	return structuredClone(value);
}

export function saveState(name: StateName, value: unknown) {
	const path = join(stateDir(), `${name}.json`);
	const tmp = join(stateDir(), `${name}.tmp`);
	writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 });
	renameSync(tmp, path);
	try {
		const meta = statSync(path);
		stateCache.set(path, {
			mtimeMs: meta.mtimeMs,
			size: meta.size,
			ino: meta.ino,
			value: structuredClone(value),
		});
	} catch {
		stateCache.delete(path);
	}
}

export function eligible(target: string): boolean {
	if (!supported(target)) return false;
	try {
		const state = readState("state");
		if (!record(state) || !record(state.chat)) return false;
		let newest: string | undefined;
		let last = -Infinity;
		for (const [jid, stamp] of Object.entries(state.chat)) {
			if (
				supported(jid) &&
				typeof stamp === "number" &&
				Number.isFinite(stamp) &&
				stamp > last
			) {
				newest = jid;
				last = stamp;
			}
		}
		const age = Date.now() / 1000 - last;
		return newest === target && age >= -60 && age <= 1800;
	} catch {
		return false;
	}
}

function message(item: Data, fromMe: unknown) {
	const { time, text } = item;
	if (
		typeof fromMe !== "boolean" ||
		typeof time !== "string" ||
		typeof text !== "string" ||
		!text.isWellFormed()
	)
		throw new TypeError("invalid message fields");
	const match = timestamp.exec(time);
	const millis = Date.parse(time);
	// Date.parse normalizes impossible dates. Compare the local calendar part before applying the offset.
	if (
		!match ||
		!Number.isFinite(millis) ||
		time.startsWith("0000") ||
		new Date(time.slice(0, 10)).toISOString().slice(0, 10) !== time.slice(0, 10)
	)
		throw new TypeError("invalid timestamp");
	const at =
		millis / 1000 + Number((match[1] ?? "").padEnd(6, "0").slice(3, 6)) / 1e6;
	return {
		at,
		entry: {
			time,
			from_me: fromMe,
			text: text.replace(privateDetails, "[private]"),
		},
	};
}

export function validate(data: Data) {
	if (data.event !== "whatsapp_wake") throw new TypeError("invalid wake");
	const { chat_jid: target, trigger, recent_messages: recent } = data;
	if (!supported(target)) throw new TypeError("unsupported chat");
	if (!record(trigger)) throw new TypeError("invalid trigger");
	const { at, entry } = message(trigger, data.from_me);
	const identity = trigger.id;
	if (
		typeof identity !== "string" ||
		!identity.trim() ||
		/[\p{Cc}]/u.test(identity) ||
		!identity.isWellFormed() ||
		[...identity].length > 256
	)
		throw new TypeError("invalid message id");
	const age = Date.now() / 1000 - at;
	if (age < -60 || age > 300) throw new TypeError("stale wake");
	if (!entry.text.trim() || [...entry.text].length > 4000)
		throw new TypeError("invalid trigger text");
	if (!Array.isArray(recent) || recent.length > 20)
		throw new TypeError("invalid context");
	const context = [];
	for (const row of recent) {
		if (!record(row) || ("chat_jid" in row && row.chat_jid !== target))
			throw new TypeError("invalid context row");
		const prior = message(row, row.from_me);
		const previous = prior.entry;
		if (prior.at > at || !previous.text.trim()) continue;
		if (
			previous.time === entry.time &&
			previous.from_me === entry.from_me &&
			previous.text === entry.text
		)
			continue;
		context.push({
			...previous,
			text: [...previous.text].slice(0, 500).join(""),
		});
	}
	const history = context.slice(-6);
	const text = JSON.stringify({
		event: "whatsapp_wake",
		trigger: entry,
		recent_messages: history,
	});
	const id = BigInt(`0x${replyKey(target, identity).slice(0, 16)}`).toString();
	return {
		id,
		text,
		target,
		stamp: entry.time,
		quote: identity,
		entry,
		context: history,
		expires: Math.floor(at) + 1800,
	};
}

export async function runWacli(...args: string[]) {
	const { HOME, PATH, WACLI_STORE_DIR } = process.env;
	const { stdout } = await execute("wacli", ["--json", ...args], {
		env: { HOME, PATH, WACLI_STORE_DIR },
		timeout: 30000,
		killSignal: "SIGKILL",
		maxBuffer: 16 * 1024 * 1024,
	});
	const response: unknown = JSON.parse(stdout.slice(stdout.indexOf("{")));
	if (!record(response) || response.success !== true || !record(response.data))
		throw new TypeError("wacli operation failed");
	return response.data;
}

export function echoKey(text: string) {
	// Fold each character separately so final sigma and multi-character folds match stored hashes.
	const folded = Array.from(text.trim().replace(/\s+/gu, " "), (c) => {
		if (c === "ı") return c;
		if (c === "ẞ") return "ss";
		if (/[\u13a0-\u13fd\uab70-\uabbf]/u.test(c)) return c.toUpperCase();
		return c.toUpperCase().toLowerCase();
	}).join("");
	return createHash("sha256").update(folded).digest("hex");
}

export function replyKey(jid: string, id: string) {
	return createHash("sha256").update(`${jid}\0${id}`).digest("hex");
}

type Receipt = [time: number, echo: string, reply?: string, agent?: string];
export function recentSends(): Receipt[] {
	const rows = readState("sent");
	if (rows === undefined) return [];
	if (!Array.isArray(rows)) throw new TypeError("invalid sent history");
	const recent: Receipt[] = [];
	const now = Date.now() / 1000;
	for (const row of rows) {
		if (
			!Array.isArray(row) ||
			!Number.isFinite(row[0]) ||
			typeof row[1] !== "string" ||
			!(
				row.length === 2 ||
				(typeof row[2] === "string" &&
					(row.length === 3 ||
						(row.length === 4 && typeof row[3] === "string")))
			)
		)
			throw new TypeError("invalid receipt");
		if (now - row[0] < 3600) {
			const receipt: Receipt = [row[0], row[1]];
			if (row.length >= 3) receipt.push(row[2]);
			if (row.length === 4) receipt.push(row[3]);
			recent.push(receipt);
		}
	}
	return recent;
}

export function validText(text: string) {
	return (
		!!text.trim() &&
		text.length <= 4000 &&
		text.isWellFormed() &&
		!text.includes("\0") &&
		!text.includes("\x1e")
	);
}

export async function send(
	target: string,
	quote: string,
	agent: string,
	body: string,
	active: () => boolean,
): Promise<boolean> {
	const text = `[${agent === "dot" ? "Dot" : agent}] ${body}`;
	const store = process.env.WACLI_STORE_DIR;
	if (!store || !supported(target) || !quote || !active()) return false;
	try {
		if (!statSync(join(store, ".send.sock")).isSocket()) return false;
		const doctor = await runWacli("--read-only", "doctor");
		if (!doctor.authenticated || doctor.session_revoked || !active())
			return false;
		const args = [
			"send",
			"text",
			`--to=${target}`,
			`--reply-to=${quote}`,
			`--message=${text}`,
		];
		if (doctor.linked_jid === target) args.push("--allow-self");
		// Reserve before sending: an ambiguous outcome must still count against both limits.
		const sent = recentSends();
		const now = Date.now() / 1000;
		const last = sent.at(-1);
		if (sent.length >= 6 || (last && now - last[0] < 30)) return false;
		const receipt: Receipt = [now, echoKey(text)];
		sent.push(receipt);
		saveState("sent", sent);
		const result = await runWacli(...args);
		if (result.sent !== true) return false;
		if (typeof result.id === "string" && result.id) {
			receipt.push(replyKey(target, result.id), agent);
			try {
				saveState("sent", sent);
			} catch {
				// Losing a quoted-reply receipt cannot undo a confirmed send.
			}
		}
		return true;
	} catch {
		return false;
	}
}
