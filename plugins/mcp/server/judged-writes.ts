// Changes of what a server runs, under device policy: the server is closed to everyone, changed only if policy allows
// it at that moment, and opened again with what was saved. One change at a time per server.
import { type Context, reportError, sleep } from "@earendil-works/pi-roam/v1";
import {
	type Current,
	type JudgedRow,
	policyNow,
	policyRefusal,
	policySnapshot,
	sameRuns,
	storeWork,
	ThingKinds,
	type ThingRuns,
	Things,
	writeBlock,
} from "@earendil-works/pi-roam/v1/server";
import {
	type McpServerId,
	McpServerKind,
	type McpTransport,
} from "../contract.ts";
import type { FacetSelf } from "../plugin.ts";
import { runsOf } from "./runs.ts";

const RETRY_MS = 5_000;
/** `runsState` of a server that a change closed. */
const CHANGING = 2;

export type Writer = Parameters<typeof writeBlock>[4];

export class JudgedWrites {
	readonly #saved: (
		server: McpServerId,
		context: Context,
	) => Promise<McpTransport | null>;
	readonly #things;
	readonly #kinds;
	readonly #policy;
	readonly #turns = new Map<McpServerId, Promise<unknown>>();
	/** Servers still closed because opening them again failed. */
	readonly #closed = new Set<McpServerId>();
	readonly #retries;
	#live: Context | undefined;

	constructor(
		self: FacetSelf,
		saved: (
			server: McpServerId,
			context: Context,
		) => Promise<McpTransport | null>,
	) {
		this.#saved = saved;
		this.#things = self.get(Things, {});
		this.#kinds = self.registry(ThingKinds);
		this.#policy = policySnapshot(self);
		this.#retries = self.writable(0);
		self.onLive((context) => {
			this.#live = context;
		});
		self.on(this.#retries, async (_count, context) => {
			await sleep(RETRY_MS, context);
			for (const server of [...this.#closed]) {
				this.#closed.delete(server);
				await this.recover(server, context).catch((error: unknown) =>
					reportError(`mcp: ${server} stays closed for now`, error, context),
				);
			}
		});
	}

	/** Runs `work` once the server's earlier changes are done. */
	inTurn<T>(server: McpServerId, work: () => Promise<T>): Promise<T> {
		const before = this.#turns.get(server) ?? Promise.resolve();
		const run = before.then(work, work);
		const done = run
			.catch(() => undefined)
			.then(() => {
				if (this.#turns.get(server) === done) this.#turns.delete(server);
			});
		this.#turns.set(server, done);
		return run;
	}

	/**
	 * Changes a live server to `next` with `write`, which calls its argument in its commit. False when nothing
	 * changed: it runs that already, or it is gone.
	 */
	change(
		server: McpServerId,
		next: McpTransport,
		writer: Writer,
		write: (check: () => void) => Promise<void>,
		context: Context,
	): Promise<boolean> {
		return this.inTurn(server, async () => {
			const work = this.#work(context);
			const saved = await this.#saved(server, work);
			const row = await this.#things.judgedRow({ thing: server }, work);
			if (saved === null || row === null) return false;
			const runs = runsOf(next);
			if (
				sameRuns(runsOf(saved), runs) &&
				row.runs !== undefined &&
				sameRuns(row.runs, runs)
			)
				return false;
			this.#judge(row, runs, writer);
			const { token } = await this.#things.markRuns({ thing: server }, work);
			try {
				await write(() => this.#judge(row, runs, writer));
			} finally {
				await this.#open(server, token, work);
			}
			return true;
		});
	}

	/** Opens a server whose last change never finished. */
	recover(server: McpServerId, context: Context): Promise<void> {
		return this.inTurn(server, async () => {
			const work = this.#work(context);
			const row = await this.#things.judgedRow({ thing: server }, work);
			if (row === null) return;
			const saved = await this.#saved(server, work);
			if (
				saved !== null &&
				row.runs !== undefined &&
				sameRuns(row.runs, runsOf(saved))
			)
				return;
			if (saved === null && row.runsState === CHANGING) return;
			const { token } = await this.#things.markRuns({ thing: server }, work);
			await this.#open(server, token, work);
		});
	}

	async #open(
		server: McpServerId,
		token: string,
		work: Context,
	): Promise<void> {
		try {
			const saved = await this.#saved(server, work);
			const current: Current = saved
				? { kind: "known", runs: runsOf(saved) }
				: { kind: "unknown", why: "no transport" };
			await this.#things.settleRuns({ thing: server, token, current }, work);
		} catch (error) {
			reportError(`mcp: ${server} stays closed for now`, error, work);
			this.#closed.add(server);
			this.#retries.set(this.#retries.value + 1);
		}
	}

	#judge(row: JudgedRow, runs: ThingRuns, writer: Writer): void {
		const facts = this.#kinds.value.get(McpServerKind.name)?.value.policy;
		if (facts === undefined)
			throw policyRefusal(McpServerKind.name, { reason: "unregistered" });
		const block = writeBlock(policyNow(this.#policy), facts, row, runs, writer);
		if (block !== undefined) throw policyRefusal(McpServerKind.name, block);
	}

	/** What is saved gets opened again even when whoever asked for it is gone. */
	#work(context: Context): Context {
		if (!this.#live) throw new Error("mcp: the store isn't ready yet");
		return storeWork(context, this.#live);
	}
}
