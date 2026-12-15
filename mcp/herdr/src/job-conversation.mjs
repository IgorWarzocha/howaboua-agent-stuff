import { BridgeError } from "./errors.mjs";
import { runRemoteJobReader } from "./job-reader.mjs";

// Runs unchanged on the pinned machine. The offset counts visible Unicode
// characters, never file bytes: every page starts by verifying the task.
async function scan(
	{ path, session, user, digest, start, end, offset },
	signal,
) {
	const { open } = await import("node:fs/promises");
	const { createHash } = await import("node:crypto");
	const { isAbsolute, extname } = await import("node:path");
	if (
		!isAbsolute(path) ||
		extname(path) !== ".jsonl" ||
		typeof session !== "string" ||
		!session ||
		typeof user !== "string" ||
		!user ||
		!Number.isSafeInteger(start) ||
		!Number.isSafeInteger(end) ||
		start <= 0 ||
		end <= start ||
		end - start > 256 * 1024 * 1024
	)
		throw Error();

	const file = await open(path, "r");
	try {
		const stat = await file.stat();
		if (!stat.isFile() || stat.size < end) throw Error();
		async function bytes(pos, length) {
			signal?.throwIfAborted();
			const buffer = Buffer.alloc(length);
			if ((await file.read(buffer, 0, length, pos)).bytesRead !== length)
				throw Error();
			return buffer;
		}
		const head = await bytes(0, Math.min(start, 65536));
		const newline = head.indexOf(10);
		if (newline < 0 || (await bytes(start - 1, 1))[0] !== 10) throw Error();
		const header = JSON.parse(head.subarray(0, newline));
		if (
			header.type !== "session" ||
			header.version !== 3 ||
			header.id !== session
		)
			throw Error();

		async function* records() {
			const maxLine = 4 * 1024 * 1024;
			for (let pos = start; pos < end;) {
				const chunk = await bytes(pos, Math.min(end - pos, 2 * maxLine));
				let from = 0;
				for (;;) {
					const to = chunk.indexOf(10, from);
					if (to < 0) {
						if (chunk.length - from > maxLine) throw Error();
						// A live observation may end mid-write. Never complete it
						// from bytes appended after the observation.
						if (pos + chunk.length === end) return;
						break;
					}
					if (to - from > maxLine) throw Error();
					yield JSON.parse(chunk.subarray(from, to));
					from = to + 1;
				}
				pos += from;
			}
		}

		const messages = [];
		const seen = new Set();
		let tail;
		let position = 0;
		for await (const entry of records()) {
			const { id } = entry;
			if (
				typeof id !== "string" ||
				!id ||
				seen.has(id) ||
				Buffer.byteLength(JSON.stringify(id)) > 64
			)
				throw Error();
			seen.add(id);
			const message = entry.type === "message" ? entry.message : undefined;
			const role = message?.role;
			if (!tail ? id !== user || role !== "user" : entry.parentId !== tail)
				throw Error();
			tail = id;
			if (role !== "user" && role !== "assistant") continue;
			const text =
				typeof message.content === "string"
					? message.content
					: message.content
							.filter((x) => x.type === "text" && typeof x.text === "string")
							.map((x) => x.text)
							.join("\n");
			if (
				id === user &&
				createHash("sha256").update(text).digest("hex") !== digest
			)
				throw Error();

			// Even fully escaped text and IDs must fit the 90 KB remote JSON budget.
			let part = "";
			for (const char of text) {
				if (position >= offset) {
					if (position - offset === 14000 || messages.length === 50) {
						if (part) messages.push({ role, text: part, id });
						return { messages, next_offset: position };
					}
					part += char;
				}
				position++;
			}
			if (part) messages.push({ role, text: part, id });
		}
		if (!tail) throw Error();
		return position < offset
			? { invalid: true }
			: { messages, next_offset: null };
	} finally {
		await file.close();
	}
}

export async function readConversation(ctx, job, signal, offset = 0) {
	if (!Number.isSafeInteger(offset) || offset < 0)
		throw new BridgeError("invalid_arguments");
	const input = {
		path: job.path,
		session: job.cursor?.session,
		user: job.cursor?.user,
		digest: job.digest,
		start: job.cursor?.conversationStart,
		end: job.cursor?.conversationEnd,
		offset,
	};
	try {
		signal?.throwIfAborted();
		const page = job.machine_id === "local" ? await scan(input, signal)
			: await runRemoteJobReader(ctx, job.machine_id, signal, scan, input);
		if (page.invalid) throw new BridgeError("invalid_arguments");
		const { messages, next_offset } = page;
		if (
			!Array.isArray(messages) ||
			messages.length > 50 ||
			(next_offset !== null &&
				(!Number.isSafeInteger(next_offset) || next_offset <= offset))
		)
			throw Error();
		return {
			messages: messages.map(({ role, text, id }) => {
				if (
					!["user", "assistant"].includes(role) ||
					typeof text !== "string" ||
					typeof id !== "string"
				)
					throw Error();
				return { role, text, id };
			}),
			next_offset,
		};
	} catch (error) {
		if (signal?.aborted) throw new BridgeError("cancelled");
		if (error instanceof BridgeError) throw error;
		throw new BridgeError(
			"reply_unavailable",
			"Check the pinned Pi conversation and remote Node.js availability.",
		);
	}
}
