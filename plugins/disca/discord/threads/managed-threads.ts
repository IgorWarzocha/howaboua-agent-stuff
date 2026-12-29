import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { JsonObject } from "../contracts.ts";
import type { DiscaConfig } from "../config.ts";
import type { DiscordThreadSeedPost } from "../contracts.ts";
import { assertPublicDiscordPayload } from "../delivery/delivery-contract.ts";
import type { DiscordInbox } from "../inbox/inbox.ts";
import type { DiscordTurn } from "../inbox/turn-store.ts";
import { sanitizeDiscordLabel, sanitizeDiscordText } from "../sanitize.ts";
import { retryDiscordWrite } from "../state/state-write.ts";
import { writeDiscordState } from "../state/state.ts";
import type {
	CreateThreadInput,
	InspectThreadsInput,
} from "../tools/thread-tools.ts";
import {
	DiscordThreadWriteRejected,
	type DiscordThreadTransport,
} from "./thread-transport.ts";

export interface DiscordManagedThread {
	channelId: string;
	name: string;
	parentChannelId: string;
	seed: readonly DiscordThreadSeedPost[];
	opener?: { id: string; text: string; receivedAt: string };
}

export type FindManagedThreadParent = (
	channelId: string,
) => string | null | undefined;

type ThreadState =
	| "creating"
	| "created"
	| "opening"
	| "opened"
	| "bound"
	| "create_rejected"
	| "opener_rejected";
interface ThreadSetup {
	id: string;
	parentId: string;
	key: string;
	fingerprint: string;
	setupFingerprint: string;
	name: string;
	opening: string;
	seed: readonly DiscordThreadSeedPost[];
	adopted?: true;
	baselineMessageId?: string;
}
type Opener = { id: string; receivedAt: string };
interface ThreadReceipt extends ThreadSetup {
	state: ThreadState;
	opener?: Opener;
}

/** Owns the public-thread mapping and fences the two Discord writes separately. */
export class DiscordManagedThreads {
	private setupTail: Promise<unknown> = Promise.resolve();

	private readonly inbox: DiscordInbox;
	private readonly config: DiscaConfig;
	private readonly bind: (
		thread: DiscordManagedThread,
		signal: AbortSignal,
	) => Promise<void>;
	private readonly notes:
		| ((threadId: string, signal: AbortSignal) => Promise<JsonObject>)
		| undefined;
	private readonly report: (message: string) => void;

	constructor(
		inbox: DiscordInbox,
		config: DiscaConfig,
		bind: (thread: DiscordManagedThread, signal: AbortSignal) => Promise<void>,
		notes:
			| ((threadId: string, signal: AbortSignal) => Promise<JsonObject>)
			| undefined,
		report: (message: string) => void,
	) {
		this.inbox = inbox;
		this.config = config;
		this.bind = bind;
		this.notes = notes;
		this.report = report;
	}

	private get db(): DatabaseSync {
		return this.inbox.db;
	}

	parentOf(channelId: string): string | null | undefined {
		const row = this.db
			.prepare(
				"SELECT parent, state FROM disca_discord_managed_threads WHERE id = ?",
			)
			.get(channelId);
		if (!row || row["state"] === "create_rejected") return undefined;
		return row["state"] === "bound" && typeof row["parent"] === "string"
			? row["parent"]
			: null;
	}

	/** Local identities to check against Discord, not a list of existing or active channels. */
	threadIds(): string[] {
		return this.boundIds();
	}

	private boundIds(parentId?: string): string[] {
		const rows =
			parentId === undefined
				? this.db
						.prepare(
							"SELECT id FROM disca_discord_managed_threads WHERE state = 'bound'",
						)
						.all()
				: this.db
						.prepare(
							"SELECT id FROM disca_discord_managed_threads WHERE parent = ? AND state = 'bound'",
						)
						.all(parentId);
		return rows.flatMap(({ id }) =>
			typeof id === "string" && !this.config.excludedChannelIds.has(id)
				? [id]
				: [],
		);
	}

	uncertain(): number {
		return Number(
			this.db
				.prepare(
					"SELECT count(*) AS n FROM disca_discord_managed_threads WHERE state IN ('creating','opening')",
				)
				.get()?.["n"] ?? 0,
		);
	}

	async drain(): Promise<void> {
		await this.setupTail;
	}

	recover(
		transport: DiscordThreadTransport,
		signal: AbortSignal,
	): Promise<void> {
		return this.queueSetup(async () => {
			for (const row of this.db
				.prepare(
					"SELECT id FROM disca_discord_managed_threads WHERE state IN ('creating', 'created', 'opened')",
				)
				.all()) {
				signal.throwIfAborted();
				const receipt =
					typeof row["id"] === "string"
						? this.readReceipt(row["id"])
						: undefined;
				if (!receipt) continue;
				try {
					await this.finishSetup(transport, receipt, signal);
				} catch {
					signal.throwIfAborted();
					this.report(
						`Discord thread ${receipt.id} could not be recovered; no ambiguous write was repeated.`,
					);
				}
			}
		});
	}

	reconcileOpener(
		transport: DiscordThreadTransport,
		threadId: string,
		openerId: string,
		signal: AbortSignal,
	) {
		return this.queueSetup(async () => {
			signal.throwIfAborted();
			const receipt = this.readReceipt(threadId);
			if (
				receipt?.opener?.id === openerId &&
				(receipt.state === "opened" || receipt.state === "bound")
			) {
				return await this.finishSetup(transport, receipt, signal);
			}
			if (!receipt || receipt.state !== "opening" || !transport.verifyOpener) {
				throw new Error(
					"No ambiguous opener is awaiting verification for this Discord thread.",
				);
			}
			const opener = await transport.verifyOpener(
				receipt.parentId,
				threadId,
				openerId,
				receipt.opening,
			);
			await this.confirmOpener(threadId, opener);
			return await this.finishSetup(
				transport,
				{ ...receipt, state: "opened", opener },
				signal,
			);
		});
	}

	/** Adopt an existing human-created public thread under an allowed parent and bind its conversation. */
	adopt(
		transport: DiscordThreadTransport,
		parentId: string,
		threadId: string,
		triggerMessageId: string,
		signal: AbortSignal,
	): Promise<boolean> {
		return this.queueSetup(async () => {
			signal.throwIfAborted();
			if (
				!transport.prepareAdopt ||
				this.config.excludedChannelIds.has(threadId)
			)
				return false;
			const prior = this.readReceipt(threadId);
			if (prior) {
				if (prior.parentId !== parentId) return false;
				if (prior.state === "bound") return true;
				if (prior.state === "opened") {
					await this.finishSetup(transport, prior, signal);
					return true;
				}
				if (prior.state !== "create_rejected") return false;
			}
			const { name, seed } = await transport.prepareAdopt(
				parentId,
				threadId,
				triggerMessageId,
			);
			signal.throwIfAborted();
			const baselineMessageId = (BigInt(triggerMessageId) - 1n).toString();
			const key = `adopt:${threadId}:${triggerMessageId}`;
			const fingerprint = digest(JSON.stringify(["adopt", threadId, parentId]));
			const setup: ThreadSetup = {
				id: threadId,
				parentId,
				key,
				fingerprint,
				setupFingerprint: fingerprint,
				name,
				opening: "",
				seed,
				adopted: true,
				baselineMessageId,
			};
			const retained = await retryDiscordWrite(() => {
				signal.throwIfAborted();
				return this.db
					.prepare(`INSERT INTO disca_discord_managed_threads (id, parent, key, state, payload) VALUES (?, ?, ?, 'opened', ?)
          ON CONFLICT(id) DO UPDATE SET key = excluded.key, state = 'opened', payload = excluded.payload
          WHERE disca_discord_managed_threads.state = 'create_rejected' AND disca_discord_managed_threads.parent = excluded.parent`)
					.run(threadId, parentId, key, JSON.stringify(setup));
			});
			if (retained.changes !== 1) return this.parentOf(threadId) === parentId;
			await this.finishSetup(transport, { ...setup, state: "opened" }, signal);
			return true;
		});
	}

	create(
		transport: DiscordThreadTransport,
		active: () => DiscordTurn,
		taskId: string,
		input: CreateThreadInput,
		signal: AbortSignal,
	): Promise<{ threadId: string; openerId: string }> {
		return this.queueSetup(async () => {
			signal.throwIfAborted();
			const turn = active();
			const assertMayWrite = () => {
				signal.throwIfAborted();
				active();
			};
			const name = sanitizeDiscordLabel(input.name);
			const opening = sanitizeDiscordText(input.opening).trim();
			if (
				!name ||
				name.length > 100 ||
				!opening ||
				opening.length > 2000 ||
				(input.bring?.length ?? 0) > 12
			) {
				throw new Error(
					"Supply a thread name and opener within Discord limits, and up to 12 context messages.",
				);
			}
			assertPublicDiscordPayload(this.config, [name, opening].join("\n"));
			const resolveId = (handle: string) => {
				const route = this.inbox.route(handle);
				if (route.channelId !== turn.channelId)
					throw new Error(
						"Thread message handles must belong to the active parent.",
					);
				return route.messageId;
			};
			const id = resolveId(input.start_on);
			if (this.config.excludedChannelIds.has(id))
				throw new Error("This Discord thread destination is excluded.");
			const bring = [...new Set((input.bring ?? []).map(resolveId))];
			const key = `${turn.requestId}:thread:${taskId}`;
			const fingerprint = digest(JSON.stringify([id, name, opening, bring]));
			const setupFingerprint = digest(JSON.stringify([name, bring]));
			const prior = this.readReceipt(id);
			if (prior && prior.parentId !== turn.channelId)
				throw new Error("Thread receipt is not from the active parent.");
			if (prior && prior.state !== "create_rejected") {
				if (
					prior.state === "opener_rejected"
						? prior.setupFingerprint !== setupFingerprint
						: prior.fingerprint !== fingerprint
				) {
					throw new Error(
						"A thread creation was already attempted on this Discord message. Check threads before continuing.",
					);
				}
				await transport.requireParent(turn.channelId);
				assertMayWrite();
				if (prior.state === "opener_rejected") {
					// A definite rejection can be corrected, but a confirmed thread's name and seed are fixed.
					await retryDiscordWrite(() => {
						assertMayWrite();
						this.db
							.prepare(
								"UPDATE disca_discord_managed_threads SET payload = json_set(payload, '$.opening', ?, '$.fingerprint', ?) WHERE id = ?",
							)
							.run(opening, fingerprint, id);
					});
					return await this.finishSetup(
						transport,
						{ ...prior, opening, fingerprint, state: "created" },
						signal,
						assertMayWrite,
					);
				}
				return await this.finishSetup(transport, prior, signal, assertMayWrite);
			}
			const seed = await transport.prepare(turn.channelId, id, bring);
			const setup = {
				id,
				parentId: turn.channelId,
				key,
				fingerprint,
				setupFingerprint,
				name,
				opening,
				seed,
			};
			const retained = await retryDiscordWrite(() => {
				assertMayWrite();
				return this.db
					.prepare(`INSERT INTO disca_discord_managed_threads (id, parent, key, state, payload) VALUES (?, ?, ?, 'creating', ?)
          ON CONFLICT(id) DO UPDATE SET key = excluded.key, state = 'creating', payload = excluded.payload
          WHERE disca_discord_managed_threads.state = 'create_rejected' AND disca_discord_managed_threads.parent = excluded.parent`)
					.run(id, turn.channelId, key, JSON.stringify(setup));
			});
			if (retained.changes !== 1)
				throw new Error(
					"Discord thread creation could not be fenced; no request sent.",
				);
			assertMayWrite();
			try {
				await transport.create(turn.channelId, id, name, assertMayWrite);
			} catch (error) {
				if (error instanceof DiscordThreadWriteRejected) {
					await this.setState(id, "create_rejected");
					throw error;
				}
				assertMayWrite();
				this.report(`Discord thread ${id} creation outcome is uncertain.`);
				// Read back by the source message ID; never send a second creation POST.
				return await this.finishSetup(
					transport,
					{ ...setup, state: "creating" },
					signal,
					assertMayWrite,
				);
			}
			await this.setState(id, "created");
			return await this.finishSetup(
				transport,
				{ ...setup, state: "created" },
				signal,
				assertMayWrite,
			);
		});
	}

	async inspect(
		transport: DiscordThreadTransport,
		active: () => DiscordTurn,
		input: InspectThreadsInput,
		signal: AbortSignal,
	): Promise<JsonObject> {
		signal.throwIfAborted();
		const turn = active();
		if (input.action === "list") {
			const { threads, next } = await transport.list(
				turn.channelId,
				new Set(this.boundIds(turn.channelId)),
				input,
				signal,
			);
			signal.throwIfAborted();
			active();
			return {
				threads: threads.map((thread) => ({ ...thread })),
				...(next === undefined ? {} : { next }),
			};
		}
		if (
			this.parentOf(input.thread) !== turn.channelId ||
			this.config.excludedChannelIds.has(input.thread)
		) {
			throw new Error(
				"Only managed public threads in the active Discord parent can be read.",
			);
		}
		const page = await transport.read(
			turn.channelId,
			input.thread,
			input.before,
		);
		signal.throwIfAborted();
		active();
		const notes = this.notes
			? await this.notes(input.thread, signal)
			: undefined;
		signal.throwIfAborted();
		active();
		return {
			thread: { ...page.thread },
			posts: page.posts.map((post) => ({ ...post })),
			...(page.next === undefined ? {} : { next: page.next }),
			...(notes === undefined ? {} : { notes }),
		};
	}

	private async finishSetup(
		transport: DiscordThreadTransport,
		receipt: ThreadReceipt,
		signal: AbortSignal,
		assertMayWrite = () => signal.throwIfAborted(),
	) {
		const { id, parentId, name, opening, seed, key } = receipt;
		let { state, opener } = receipt;
		signal.throwIfAborted();
		if (this.config.excludedChannelIds.has(id))
			throw new Error("This Discord thread destination is excluded.");
		if (state === "creating") {
			if (!(await transport.recover(parentId, id, name))) {
				throw new Error(
					`Discord thread ${id} creation outcome is uncertain. No second create was sent.`,
				);
			}
			await this.setState(id, (state = "created"));
		}
		if (state === "created") {
			await this.setState(id, "opening", assertMayWrite);
			assertMayWrite();
			try {
				opener = await transport.open(
					parentId,
					id,
					opening,
					digest(key + ":opener").slice(0, 24),
					assertMayWrite,
				);
			} catch (error) {
				if (error instanceof DiscordThreadWriteRejected) {
					await this.setState(id, "opener_rejected");
					throw new Error(
						`Thread ${id} exists, but Discord rejected its opener.`,
					);
				}
				assertMayWrite();
				this.report(`Discord thread ${id} opener outcome is uncertain.`);
				throw new Error(
					`Thread ${id} exists, but its opener outcome is uncertain. No second opener was sent.`,
				);
			}
			await this.confirmOpener(id, opener);
			state = "opened";
		}
		if (
			state === "opening" ||
			state === "opener_rejected" ||
			state === "create_rejected" ||
			(!receipt.adopted && !opener)
		) {
			throw new Error(
				`Discord thread ${id} has no confirmed opener; no write was repeated.`,
			);
		}
		if (state === "opened") {
			signal.throwIfAborted();
			await transport.requireParent(parentId);
			assertMayWrite();
			await this.bind(
				{
					channelId: id,
					name,
					parentChannelId: parentId,
					seed,
					...(opener ? { opener: { ...opener, text: opening } } : {}),
				},
				signal,
			);
			await this.publishBinding(
				id,
				opener?.id ?? receipt.baselineMessageId ?? id,
			);
		}
		return {
			threadId: id,
			openerId: opener?.id ?? receipt.baselineMessageId ?? id,
		};
	}

	private publishBinding(id: string, openerId: string): Promise<void> {
		return retryDiscordWrite(() =>
			writeDiscordState(this.db, () => {
				const bound = this.db
					.prepare(
						"UPDATE disca_discord_managed_threads SET state = 'bound' WHERE id = ? AND state = 'opened'",
					)
					.run(id);
				if (bound.changes !== 1)
					throw new Error(
						"Discord thread binding receipt changed before publication.",
					);
				// Preserve any newer cursor. A fresh binding needs a verified starting point after restart.
				this.inbox.baseline(id, openerId);
			}),
		);
	}

	private readReceipt(id: string): ThreadReceipt | undefined {
		const row = this.db
			.prepare(
				"SELECT state, payload, opener FROM disca_discord_managed_threads WHERE id = ?",
			)
			.get(id);
		if (!row) return undefined;
		return {
			...decodeThreadSetup(row["payload"]),
			state: row["state"] as ThreadState,
			...(typeof row["opener"] === "string"
				? { opener: JSON.parse(row["opener"]) as Opener }
				: {}),
		};
	}

	private setState(
		id: string,
		state: ThreadState,
		assertMayWrite?: () => void,
	): Promise<void> {
		return retryDiscordWrite(() => {
			assertMayWrite?.();
			this.db
				.prepare(
					"UPDATE disca_discord_managed_threads SET state = ? WHERE id = ?",
				)
				.run(state, id);
		});
	}

	private confirmOpener(id: string, opener: Opener): Promise<void> {
		return retryDiscordWrite(() => {
			this.db
				.prepare(
					"UPDATE disca_discord_managed_threads SET opener = ?, state = 'opened' WHERE id = ?",
				)
				.run(JSON.stringify(opener), id);
		});
	}

	private queueSetup<T>(operation: () => Promise<T>): Promise<T> {
		const result = this.setupTail.then(operation);
		this.setupTail = result.catch(() => {});
		return result;
	}
}

function decodeThreadSetup(payload: unknown): ThreadSetup {
	if (typeof payload !== "string")
		throw new Error("Invalid Discord thread receipt.");
	// Populated only by this journal before the first external write.
	return JSON.parse(payload) as ThreadSetup;
}

function digest(input: string): string {
	return createHash("sha256").update(input).digest("hex");
}
