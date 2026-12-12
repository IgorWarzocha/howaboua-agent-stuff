import type { DatabaseSync } from "node:sqlite";

export class WakeWordError extends Error {}

const limit = 16;

function normalize(value: string) {
	return value.normalize("NFC").trim().replace(/\s+/gu, " ");
}

function pattern(phrase: string, exact = false) {
	const literal = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	if (exact) return new RegExp(`^${literal}$`, "iu");
	const word = "[\\p{L}\\p{M}\\p{N}_]";
	return new RegExp(`(?<!${word})${literal}(?!${word})`, "iu");
}

function parse(input: unknown) {
	if (!input || typeof input !== "object" || Array.isArray(input))
		throw new WakeWordError("Expected a wake_words request.");
	const { action, chat = "", phrases, text } = input as Record<string, unknown>;
	if (
		typeof chat !== "string" ||
		("chat" in input &&
			(!chat.trim() ||
				chat !== chat.trim() ||
				chat.length > 128 ||
				chat.includes("\0")))
	)
		throw new WakeWordError("Invalid chat.");
	const keys = ["action", "chat"];
	if (action === "add" || action === "remove") keys.push("phrases");
	else if (action === "test") keys.push("text");
	else if (action !== "list")
		throw new WakeWordError("Use list, add, remove or test.");
	if (Object.keys(input).some((key) => !keys.includes(key)))
		throw new WakeWordError("Unexpected wake_words field.");
	if (action === "list") return { action, chat } as const;
	if (action === "test") {
		if (typeof text !== "string" || !text.trim() || [...text].length > 4096)
			throw new WakeWordError("Provide 1–4096 characters of text.");
		return { action, chat, text } as const;
	}
	if (!Array.isArray(phrases) || !phrases.length || phrases.length > limit)
		throw new WakeWordError("Provide 1–16 phrases.");
	return {
		action,
		chat,
		phrases: phrases.map((value) => {
			const phrase = typeof value === "string" ? normalize(value) : "";
			const length = [...phrase].length;
			if (
				length < 2 ||
				length > 64 ||
				!/[\p{L}\p{N}]/u.test(phrase) ||
				/[\p{Cc}\p{Cf}\p{Cs}]/u.test(phrase)
			)
				throw new WakeWordError(
					"Use 2–64 visible characters including a letter or number per phrase.",
				);
			return phrase;
		}),
	} as const;
}

// Callers resolve the authenticated owner and authorize the chat before every operation.
// Namespace limits conflicts to agents that can hear the same sender.
export class WakeWords {
	readonly #db: DatabaseSync;
	constructor(db: DatabaseSync) {
		this.#db = db;
		db.exec(`CREATE TABLE IF NOT EXISTS wake_words (
			owner TEXT NOT NULL, namespace TEXT NOT NULL, chat TEXT NOT NULL, phrase TEXT NOT NULL,
			PRIMARY KEY(owner,chat,phrase)
		);
		CREATE INDEX IF NOT EXISTS wake_words_namespace ON wake_words(namespace);`);
	}

	revoke(owner: string) {
		this.#db.prepare("DELETE FROM wake_words WHERE owner=?").run(owner);
	}

	#phrases(owner: string, chat: string, includeGlobal: boolean) {
		return this.#db
			.prepare(
				"SELECT DISTINCT phrase FROM wake_words WHERE owner=? AND (chat=? OR (? AND chat='')) ORDER BY phrase",
			)
			.all(owner, chat, Number(includeGlobal))
			.map((row) => String(row.phrase));
	}

	matches(owner: string, chat: string, text: string) {
		const message = normalize(text);
		return this.#phrases(owner, chat, true).some((phrase) =>
			pattern(phrase).test(message),
		);
	}

	manage(
		owner: string,
		input: unknown,
		namespace = "",
	): { phrases: string[]; matched?: boolean } {
		const request = parse(input);
		const { action, chat } = request;
		if (action === "test")
			return {
				phrases: this.#phrases(owner, chat, true),
				matched: this.matches(owner, chat, request.text),
			};
		if (action === "list")
			return { phrases: this.#phrases(owner, chat, false) };
		const db = this.#db;
		db.exec("SAVEPOINT manage_wake_words");
		try {
			const existing = this.#phrases(owner, chat, false);
			const others =
				action === "add"
					? db
							.prepare(
								"SELECT phrase FROM wake_words WHERE namespace=? AND owner<>? AND (chat='' OR ?='' OR chat=?)",
							)
							.all(namespace, owner, chat, chat)
					: [];
			for (const phrase of request.phrases) {
				const exact = pattern(phrase, true);
				const saved = existing.find((value) => exact.test(value));
				if (action === "remove") {
					if (saved)
						db.prepare(
							"DELETE FROM wake_words WHERE owner=? AND chat=? AND phrase=?",
						).run(owner, chat, saved);
					continue;
				}
				if (saved) continue;
				const match = pattern(phrase);
				if (
					others.some(
						(row) =>
							match.test(String(row.phrase)) ||
							pattern(String(row.phrase)).test(phrase),
					)
				)
					throw new WakeWordError("Wake phrase conflicts with another agent.");
				db.prepare(
					"INSERT INTO wake_words(owner,namespace,chat,phrase) VALUES(?,?,?,?)",
				).run(owner, namespace, chat, phrase);
				existing.push(phrase);
			}
			const count = db
				.prepare("SELECT count(*) AS n FROM wake_words WHERE owner=?")
				.get(owner);
			if (Number(count?.n) > limit)
				throw new WakeWordError(
					"Maximum 16 phrases per agent across all chats.",
				);
			const phrases = this.#phrases(owner, chat, false);
			db.exec("RELEASE manage_wake_words");
			return { phrases };
		} catch (error) {
			db.exec("ROLLBACK TO manage_wake_words; RELEASE manage_wake_words");
			throw error;
		}
	}
}
