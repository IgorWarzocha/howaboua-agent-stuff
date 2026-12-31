import {
	lstatSync,
	statfsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";

export type StoredPoll = {
	id: string;
	question: string;
	options: string[];
	closesAt: number;
	counts: number[];
	votes?: Record<string, number>;
	sent: boolean;
};

const retention = 60 * 60 * 1000;
const chatKey = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}_\d+$/iu;

function isPoll(value: unknown): value is StoredPoll {
	if (!value || typeof value !== "object") return false;
	const poll = value as Partial<StoredPoll>;
	const { options, counts, votes } = poll;
	return (
		typeof poll.id === "string" &&
		typeof poll.question === "string" &&
		typeof poll.sent === "boolean" &&
		Number.isSafeInteger(poll.closesAt) &&
		Array.isArray(options) &&
		options.every((option) => typeof option === "string") &&
		Array.isArray(counts) &&
		counts.length === options.length &&
		counts.every((count) => Number.isSafeInteger(count) && count >= 0) &&
		(votes === undefined ||
			(votes !== null &&
				typeof votes === "object" &&
				!Array.isArray(votes) &&
				Object.values(votes).every(
					(choice) =>
						Number.isInteger(choice) && choice >= 0 && choice < options.length,
				)))
	);
}

function restore(path: string) {
	const raw = readFileSync(path, "utf8");
	try {
		const poll: unknown = JSON.parse(raw);
		if (isPoll(poll)) return poll;
	} catch {
		// JSON syntax errors may quote private data.
	}
	console.error("Discarding unreadable streaming poll");
	rmSync(path);
}

function retained(poll: StoredPoll, now: number) {
	if (now >= poll.closesAt + retention) return undefined;
	if (poll.votes && now >= poll.closesAt) {
		const { votes: _, ...results } = poll;
		return results;
	}
	return poll;
}

// The instance path identifies the Pi, but no poll files go into that path.
// /dev/shm is shared: never follow a link or accept someone else's directory.
function ramDirectory(instance: string) {
	if (process.platform !== "linux" || !process.getuid) return;
	const uid = process.getuid();
	const id = createHash("sha256").update(instance).digest("hex");
	const directory = join("/dev/shm", "pi-roam-polls-" + uid + "-" + id);
	try {
		if (statfsSync("/dev/shm").type !== 0x01021994) return;
		mkdirSync(directory, { recursive: true, mode: 0o700 });
		const info = lstatSync(directory);
		if (
			info.isDirectory() &&
			info.uid === uid &&
			(info.mode & 0o077) === 0 &&
			statfsSync(directory).type === 0x01021994
		)
			return directory;
	} catch {
		// Missing or restricted tmpfs: keep only this process's map.
	}
}

export class PollStore {
	private readonly directory: string | undefined;
	private readonly changed: (key: string) => void;
	private readonly polls = new Map<string, StoredPoll>();
	private readonly timers = new Map<string, NodeJS.Timeout>();
	private readonly notifying = new Set<string>();
	private running = false;

	constructor(instance: string, changed: (key: string) => void) {
		this.directory = ramDirectory(instance);
		this.changed = changed;
	}

	start() {
		this.stop();
		if (!this.directory) {
			this.running = true;
			return;
		}
		try {
			const files = readdirSync(this.directory);
			// A missed close may need the same temporary path as an interrupted write.
			for (const file of files) {
				if (file.endsWith(".tmp")) rmSync(join(this.directory, file));
			}
			for (const file of files) {
				const key = file.slice(0, -5);
				if (!file.endsWith(".json") || !chatKey.test(key)) continue;
				const poll = restore(join(this.directory, file));
				if (!poll) continue;
				const current = retained(poll, Date.now());
				if (current !== poll) this.persist(key, current);
				if (current) this.track(key, current);
			}
			this.running = true;
		} catch (error) {
			this.stop();
			throw error;
		}
	}

	stop() {
		this.running = false;
		for (const timer of this.timers.values()) clearTimeout(timer);
		this.timers.clear();
		this.polls.clear();
	}

	// Shared snapshot across readers. Copy before editing, including nested votes and counts.
	get(key: string): StoredPoll | undefined {
		const poll = this.polls.get(key);
		if (!poll) return;
		const current = retained(poll, Date.now());
		if (current !== poll) this.commit(key, current);
		return current;
	}

	put(key: string, poll: StoredPoll) {
		if (!this.running || !chatKey.test(key))
			throw new Error("Invalid poll destination");
		this.commit(key, retained(poll, Date.now()));
	}

	close(key: string) {
		const poll = this.polls.get(key);
		if (poll?.votes)
			this.put(key, { ...poll, closesAt: Math.min(Date.now(), poll.closesAt) });
	}

	private persist(key: string, poll: StoredPoll | undefined) {
		if (!this.directory) return;
		const path = join(this.directory, key + ".json");
		if (!poll) {
			rmSync(path, { force: true });
			return;
		}
		const temp = path + ".tmp";
		try {
			writeFileSync(temp, JSON.stringify(poll), {
				flag: "wx",
				mode: 0o600,
			});
			renameSync(temp, path);
		} catch (error) {
			rmSync(temp, { force: true });
			throw error;
		}
	}

	private commit(key: string, poll: StoredPoll | undefined) {
		this.persist(key, poll);
		this.track(key, poll);
		// A reader may observe the deadline passing during publication.
		if (this.notifying.has(key)) return;
		this.notifying.add(key);
		try {
			this.changed(key);
		} finally {
			this.notifying.delete(key);
		}
	}

	private track(key: string, poll: StoredPoll | undefined) {
		clearTimeout(this.timers.get(key));
		if (!poll) {
			this.timers.delete(key);
			this.polls.delete(key);
			return;
		}
		this.polls.set(key, poll);
		const deadline = poll.closesAt + (poll.votes ? 0 : retention);
		this.schedule(key, Math.min(deadline - Date.now(), retention));
	}

	private schedule(key: string, delay: number) {
		const timer = setTimeout(() => {
			if (!this.running || this.timers.get(key) !== timer) return;
			const poll = this.polls.get(key);
			if (!poll) return;
			const current = retained(poll, Date.now());
			try {
				if (current === poll) this.track(key, poll);
				else this.commit(key, current);
			} catch (error) {
				console.error("Streaming poll cleanup failed", error);
				if (this.timers.get(key) === timer) this.schedule(key, 1000);
			}
		}, delay);
		this.timers.set(key, timer.unref());
	}
}
