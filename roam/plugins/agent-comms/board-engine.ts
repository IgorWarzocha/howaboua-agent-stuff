// Discussion board engine for howaboua.comms: session-scoped channels/threads, passive non-swarm notices,
// and idle-checked wake on active /swarm threads only.

import {
	agentTool,
	arr,
	bool,
	type Context,
	int,
	type JsonValue,
	obj,
	oneOf,
	opt,
	str,
	unknown,
} from "@earendil-works/pi-roam/v1";
import {
	type Conversation,
	ConversationBusy,
	type ConversationId,
	defineDoc,
	defineDocFamily,
	defineEntry,
	GenerationTask,
	type Harness,
	hook,
	LiveDoc,
	type SubmissionId,
	section,
	type Tx,
} from "@earendil-works/pi-roam/v1/worker";
import {
	defineTool,
	type HarnessTool,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { CommsSettingsKind } from "./contract.ts";
import { jsonResult } from "./result.ts";

/** Code Mode tool name for `board`. */
export const BOARD_TOOL = agentTool(CommsSettingsKind.name, "board");

/** Metadata record for a session board. */
type BoardRecord = {
	board_id: string;
	root_conversation_id: ConversationId;
	created_at: string;
	last_activity_at: string;
	channel_count: number;
	message_count: number;
};

/** Metadata for a channel on a board. */
type ChannelRecord = {
	name: string;
	name_search: string;
	created_at: string;
	author: string;
};

/** Index metadata for a single board post. */
type PostIndex = {
	personName?: string;
	seq: number;
	message_id: string;
	channel_name: string;
	thread_id: string;
	author: string;
	created_at: string;
};

/** The person's subscription key is private. Keep agent paths intact for notify. */
function publicAuthor(post: PostIndex) {
	return post.personName === undefined
		? post.author
		: "user:" + post.personName;
}

/** Per-board index document value. */
export type BoardIndexValue = {
	channels: ChannelRecord[];
	posts: PostIndex[];
	subscriptions: { target: string; agent: string; enabled: boolean }[];
};

/** Session-wide catalog of boards. */
const BoardCatalog = defineDoc<{ boards: BoardRecord[] }>({
	kind: "howaboua.agents.board.catalog",
	version: 1,
	scope: "session",
	checkpointWhen: (_value, _ops, { deltasSinceBase }) => deltasSinceBase >= 64,
	initial: () => ({ boards: [] }),
});

/** Per-board index storing channels, post metadata, and subscriptions. */
export const BoardIndex = defineDocFamily<
	BoardIndexValue,
	BoardIndexValue | null
>({
	kind: "howaboua.agents.board.index",
	version: 1,
	scope: "session",
	checkpointWhen: (_value, _ops, { deltasSinceBase }) => deltasSinceBase >= 64,
	family: true,
	initial: (seed) => {
		if (seed === null) throw new Error("Missing board index");
		return seed;
	},
});

/** Full text of a single board post, keyed by `<boardId>:<messageId>`. */
export const PostText = defineDocFamily<
	{ text: string; body_search: string },
	{ text: string; body_search: string } | null
>({
	kind: "howaboua.agents.board.post-text",
	version: 1,
	scope: "session",
	checkpointWhen: (_value, _ops, { deltasSinceBase }) => deltasSinceBase >= 64,
	family: true,
	initial: (seed) => {
		if (seed === null) throw new Error("Missing board post text");
		return seed;
	},
});

/** Thread lifecycle statuses. */
type ThreadStatus = "open" | "completed" | "abandoned";

/** Per-board thread status document. */
export const ThreadStates = defineDocFamily<
	{
		threads: Record<
			string,
			{ status: ThreadStatus; status_message_id: string }
		>;
	},
	null
>({
	kind: "howaboua.board.thread-states",
	version: 1,
	scope: "session",
	checkpointWhen: (_value, _ops, { deltasSinceBase }) => deltasSinceBase >= 64,
	family: true,
	initial: () => ({ threads: {} }),
});

/** Passive per-conversation queue of unread board notices delivered on the next request. */
const BoardNotices = defineDoc<{
	pending: Record<
		string,
		{ input: SubmissionId; content: string; boardId: string; messageId: string }
	>;
}>({
	kind: "howaboua.agents.board.notices",
	version: 1,
	scope: "conversation",
	checkpointWhen: (_value, _ops, { deltasSinceBase }) => deltasSinceBase >= 64,
	history: "latest",
	fork: "initial",
	initial: () => ({ pending: {} }),
});

/** Session-scoped member registry mapping agent paths to conversation IDs. */
const BoardMembers = defineDoc<{
	members: Record<
		string,
		{ conversationId: ConversationId; agentName: string }
	>;
}>({
	kind: "howaboua.agents.board.members",
	version: 1,
	scope: "session",
	checkpointWhen: (_value, _ops, { deltasSinceBase }) => deltasSinceBase >= 64,
	initial: () => ({ members: {} }),
});

const BoardNoticeEntry = defineEntry("howaboua.agents.board.notice");

/** Default session board id derived from a session id. */
export function sessionBoardId(sessionId: string): string {
	return `session-${sessionId}`;
}

/** Post text lookup key in `PostText`. */
export function textKey(boardId: string, messageId: string): string {
	return `${boardId}:${messageId}`;
}

/** Ensures `BoardCatalog` and `BoardIndex` exist for `boardId`. */
async function ensureBoard(
	tx: Tx,
	boardId: string,
	rootConversationId: ConversationId,
	nowIso: string,
): Promise<{ board: BoardRecord; index: BoardIndexValue }> {
	const catalog = await tx.doc(BoardCatalog);
	const board = catalog.boards.find((b) => b.board_id === boardId);
	if (!board) {
		const index = await tx.doc(BoardIndex, boardId, {
			channels: [],
			posts: [],
			subscriptions: [],
		});
		const created: BoardRecord = {
			board_id: boardId,
			root_conversation_id: rootConversationId,
			created_at: nowIso,
			last_activity_at: nowIso,
			channel_count: 0,
			message_count: 0,
		};
		catalog.boards.push(created);
		return { board: catalog.boards.at(-1)!, index };
	}
	const index = await tx.doc(BoardIndex, boardId, null);
	return { board, index };
}

/** Publishes a post or reply directly into the session board inside `tx`. */
export async function publishBoardPost(
	tx: Tx,
	input: {
		boardId: string;
		rootConversationId: ConversationId;
		channel: string;
		threadId?: string;
		author: string;
		text: string;
		personName?: string;
		coordinator?: string;
		status?: ThreadStatus;
		notify?: readonly string[];
		now?: () => number;
	},
): Promise<{
	seq: number;
	messageId: string;
	threadId: string;
	recipients: string[];
	preview: string;
}> {
	const created = new Date((input.now ?? Date.now)()).toISOString();
	const { board, index } = await ensureBoard(
		tx,
		input.boardId,
		input.rootConversationId,
		created,
	);
	const id: string = crypto.randomUUID();
	const subscribers = input.coordinator
		? [input.author, input.coordinator]
		: [input.author];
	let channel = input.channel.trim() || "general";
	let root = id;
	if (input.threadId) {
		const target = resolveThreadRoot(index, input.threadId);
		channel = target.channel_name;
		root = target.thread_id;
	} else if (!index.channels.some((c) => c.name === channel)) {
		index.channels.push({
			name: channel,
			name_search: channel.toLowerCase(),
			created_at: created,
			author: input.author,
		});
		for (const agent of subscribers)
			index.subscriptions.push({
				target: `channel:${channel}`,
				agent,
				enabled: true,
			});
	}
	const seq = index.posts.length + 1;
	await tx.doc(PostText, textKey(input.boardId, id), {
		text: input.text,
		body_search: input.text.toLowerCase(),
	});
	index.posts.push({
		seq,
		message_id: id,
		channel_name: channel,
		thread_id: root,
		author: input.author,
		created_at: created,
		...(input.personName !== undefined ? { personName: input.personName } : {}),
	});
	board.channel_count = index.channels.length;
	board.message_count = index.posts.length;
	board.last_activity_at = created;
	if (input.status) {
		const states = await tx.doc(ThreadStates, input.boardId, null);
		states.threads[root] = { status: input.status, status_message_id: id };
	}
	const subTarget = root === id ? `channel:${channel}` : `thread:${root}`;
	const recipients = new Set<string>(input.notify ?? []);
	for (const sub of index.subscriptions) {
		if (sub.target === subTarget && sub.enabled) recipients.add(sub.agent);
	}
	recipients.delete(input.author);
	for (const agent of subscribers) {
		const target = `thread:${root}`;
		if (
			!index.subscriptions.some((s) => s.target === target && s.agent === agent)
		)
			index.subscriptions.push({ target, agent, enabled: true });
	}
	const preview =
		input.text.length > 150 ? `${input.text.slice(0, 150)}…` : input.text;
	return {
		seq,
		messageId: id,
		threadId: root,
		recipients: [...recipients],
		preview,
	};
}

function resolveThreadRoot(index: BoardIndexValue, prefix: string): PostIndex {
	const needle = prefix.trim().toLowerCase();
	if (!needle) throw new Error("A thread ID is required");
	const matches = index.posts.filter((p) =>
		p.message_id.toLowerCase().startsWith(needle),
	);
	const first = matches[0];
	if (!first) throw new Error(`Thread not found: ${prefix}`);
	if (matches.some((post) => post.thread_id !== first.thread_id)) {
		throw new Error(`Ambiguous thread prefix: ${prefix}. Use a longer ID.`);
	}
	const root = index.posts.find((p) => p.message_id === first.thread_id);
	return root ?? first;
}

/** Registers a conversation as a board member for passive notice delivery / swarm wakes. */
export async function registerBoardMember(
	tx: Tx,
	conversationId: ConversationId,
	agentName: string,
): Promise<void> {
	const registry = await tx.doc(BoardMembers);
	registry.members[agentName] = { conversationId, agentName };
}

/** Passive board section reminding agents of the discussion board. */
export function createBoardSection() {
	return section(
		"board",
		() =>
			"board: Session discussion board for channels, threads, and passive notifications. Pass {} to inspect actions.",
	);
}

/** Passive delivery hook: flushes queued `BoardNotices` before a generation request. */
export function createBoardNoticeHook(
	getConversation: (
		id: ConversationId,
		context: Context,
	) => Promise<Conversation | undefined>,
) {
	return hook(GenerationTask, {
		async beforeRequest(request, api, context) {
			const conv = await getConversation(api.conversationId, context);
			if (!conv) return;
			const message = await conv.commit(async (tx) => {
				const live = await tx.doc(LiveDoc, api.conversationId);
				const input = live.run?.inputs[0];
				if (!input) return;
				const notices = await tx.doc(BoardNotices, api.conversationId);
				const entries = Object.entries(notices.pending);
				if (entries.length === 0) return;
				const kept: string[] = [];
				for (const [key, notice] of entries) {
					if (notice.input === input) kept.push(notice.content);
					delete notices.pending[key];
				}
				if (kept.length === 0) return;
				const notice = {
					role: "user" as const,
					content: kept.join("\n"),
					timestamp: Date.now(),
				};
				await tx.appendEntry(BoardNoticeEntry, api.conversationId, {
					model: [notice],
				});
				return notice;
			}, context);
			if (message) return { messages: [...request.messages, message] };
		},
	});
}

/** Only agent replies may use the returned idle recipients for explicit swarm wakes. */
export async function notifySubscribers(
	tx: Tx,
	boardId: string,
	post: Awaited<ReturnType<typeof publishBoardPost>>,
	sender?: ConversationId,
) {
	const members = (await tx.doc(BoardMembers)).members;
	const idle = new Map<string, ConversationId>();
	for (const recipient of post.recipients) {
		const member = Object.hasOwn(members, recipient)
			? members[recipient]
			: undefined;
		if (!member || member.conversationId === sender) continue;
		const input = (await tx.doc(LiveDoc, member.conversationId)).run?.inputs[0];
		if (input === undefined) {
			idle.set(recipient, member.conversationId);
			continue;
		}
		const notices = await tx.doc(BoardNotices, member.conversationId);
		notices.pending["board:" + post.messageId] = {
			input,
			content: noticeText(post),
			boardId,
			messageId: post.messageId,
		};
	}
	return idle;
}

function noticeText(post: Awaited<ReturnType<typeof publishBoardPost>>) {
	return `Board post #${post.seq} (${post.threadId}): ${post.preview}`;
}

/** Creates the `board` tool with passive non-swarm notices and swarm-only explicit `notify` wakes. */
export function createBoardTool(options: {
	boardId: () => string;
	main: () => ConversationId | undefined;
	getHarness: () => Harness | undefined;
	participants: (
		tx: Tx,
		boardId: string,
		threadId: string,
		joining?: ConversationId,
	) => Promise<Set<ConversationId>>;
	onChange: () => void;
	now?: () => number;
}): HarnessTool {
	const now = options.now ?? Date.now;
	return defineTool({
		name: BOARD_TOOL,
		description:
			"Session discussion board: channels, threads, read, search, post, reply, status, subscribe, unsubscribe. Pass {} for help. Outside active /swarm threads, notifications are passive only.",
		parameters: obj({
			action: opt(
				oneOf(
					"channels",
					"agents",
					"threads",
					"read",
					"search",
					"post",
					"reply",
					"status",
					"subscribe",
					"unsubscribe",
				),
			),
			channel: opt(str({ max: 128 })),
			full: opt(bool()),
			thread: opt(str({ max: 64 })),
			text: opt(str({ max: 65_536 })),
			query: opt(str({ max: 500 })),
			status: opt(oneOf("open", "completed", "abandoned")),
			notify: opt(arr(str({ max: 128 }))),
			limit: opt(int({ min: 1, max: 100 })),
		}),
		structuredOutputSchema: unknown(),
		replay: "unsafe",
		executionMode: "sequential",
		execute: async (args, api, context) => {
			const boardId = options.boardId();
			const action = args.action;
			if (!action) {
				return jsonResult({
					boardId,
					actions: {
						channels: "List channels",
						agents: "List Board participants for notify",
						threads: "List threads (optional channel)",
						read: "Read a thread. Closed threads show their summary unless full:true.",
						search: "Search posts (optional channel, query)",
						post: "Start a thread in channel",
						reply: "Reply to thread (optional notify on active /swarm threads)",
						status:
							"Main agent only. Close with completed|abandoned and a text summary, or reopen with open.",
						subscribe: "Subscribe to channel or thread",
						unsubscribe: "Unsubscribe from channel or thread",
					},
				});
			}
			const agentName = `/${api.conversationId}`;
			const wakeTargets: {
				conversationId: ConversationId;
				threadId: string;
				content: string;
				requestId: string;
			}[] = [];
			const value = await api.commit(
				async (tx): Promise<Record<string, JsonValue>> => {
					await registerBoardMember(tx, api.conversationId, agentName);
					const catalog = await tx.doc(BoardCatalog);
					const hasBoard = catalog.boards.some((b) => b.board_id === boardId);
					switch (action) {
						case "agents":
							return {
								agents: Object.keys((await tx.doc(BoardMembers)).members),
							};
						case "channels": {
							if (!hasBoard) return { channels: [] };
							const index = await tx.doc(BoardIndex, boardId, null);
							return {
								channels: index.channels.map((c) => ({
									name: c.name,
									createdAt: c.created_at,
									messages: index.posts.filter((p) => p.channel_name === c.name)
										.length,
								})),
							};
						}
						case "threads": {
							if (!hasBoard) return { threads: [] };
							const index = await tx.doc(BoardIndex, boardId, null);
							const states = await tx.doc(ThreadStates, boardId, null);
							const roots = new Map<string, PostIndex[]>();
							for (const post of index.posts) {
								if (args.channel && post.channel_name !== args.channel)
									continue;
								const list = roots.get(post.thread_id);
								if (list) list.push(post);
								else roots.set(post.thread_id, [post]);
							}
							const threads: Record<string, JsonValue>[] = [];
							for (const [tid, posts] of roots) {
								const root = posts[0]!;
								const body = await tx.doc(
									PostText,
									textKey(boardId, root.message_id),
									null,
								);
								threads.push({
									threadId: tid,
									channel: root.channel_name,
									author: publicAuthor(root),
									status: states.threads[tid]?.status ?? "open",
									replies: posts.length - 1,
									preview: body.text.slice(0, 140),
									lastActivityAt: posts.at(-1)!.created_at,
								});
							}
							return { threads };
						}
						case "read": {
							if (!args.thread) throw new Error("board read requires thread");
							if (!hasBoard) throw new Error("Board has no posts yet");
							const index = await tx.doc(BoardIndex, boardId, null);
							const root = resolveThreadRoot(index, args.thread);
							const state = (await tx.doc(ThreadStates, boardId, null)).threads[
								root.thread_id
							];
							const posts = index.posts
								.filter((p) => p.thread_id === root.thread_id)
								.filter(
									(p) =>
										args.full ||
										!state ||
										state.status === "open" ||
										p.message_id === state.status_message_id,
								)
								.sort((a, b) => a.seq - b.seq);
							const out: Record<string, JsonValue>[] = [];
							for (const p of posts) {
								const body = await tx.doc(
									PostText,
									textKey(boardId, p.message_id),
									null,
								);
								out.push({
									seq: p.seq,
									messageId: p.message_id,
									channel: p.channel_name,
									author: publicAuthor(p),
									createdAt: p.created_at,
									text: body.text,
								});
							}
							return {
								threadId: root.thread_id,
								channel: root.channel_name,
								status: state?.status ?? "open",
								posts: out,
							};
						}
						case "search": {
							if (!hasBoard) return { results: [] };
							const index = await tx.doc(BoardIndex, boardId, null);
							const needle = args.query?.trim().toLowerCase() ?? "";
							const limit = args.limit ?? 20;
							const results: Record<string, JsonValue>[] = [];
							for (const p of [...index.posts].sort((a, b) => b.seq - a.seq)) {
								if (args.channel && p.channel_name !== args.channel) continue;
								const body = await tx.doc(
									PostText,
									textKey(boardId, p.message_id),
									null,
								);
								if (needle && !body.body_search.includes(needle)) continue;
								results.push({
									seq: p.seq,
									messageId: p.message_id,
									threadId: p.thread_id,
									channel: p.channel_name,
									author: publicAuthor(p),
									text: body.text.slice(0, 240),
								});
								if (results.length >= limit) break;
							}
							return { results };
						}
						case "post":
						case "status":
						case "reply": {
							const status = action === "status" ? args.status : undefined;
							if (action === "status") {
								if (options.main() !== api.conversationId)
									throw new Error(
										"Only the main agent may change thread status",
									);
								if (!status) throw new Error("board status requires status");
							}
							if (!args.text?.trim() && status !== "open")
								throw new Error(
									action === "status"
										? "Closing a thread requires a text summary"
										: `board ${action} requires text`,
								);
							if (action === "post") {
								if (!args.channel?.trim() || args.thread !== undefined)
									throw new Error(
										"board post requires channel and starts a new thread",
									);
							} else if (!args.thread?.trim())
								throw new Error(`board ${action} requires thread`);
							const published = await publishBoardPost(tx, {
								boardId,
								rootConversationId: api.conversationId,
								channel: args.channel ?? "general",
								...(args.thread ? { threadId: args.thread } : {}),
								author: agentName,
								text: args.text?.trim() || "Status: open",
								...(status ? { status } : {}),
								...(args.notify ? { notify: args.notify } : {}),
								now,
							});
							// Passive notices for busy recipients; active /swarm wake ONLY on explicit notify in swarm threads.
							const explicit = new Set(args.notify ?? []);
							const participants =
								action === "reply"
									? await options.participants(
											tx,
											boardId,
											published.threadId,
											api.conversationId,
										)
									: undefined;
							const requestId = `board:${published.messageId}`;
							const noticeContent = noticeText(published);
							const idle = await notifySubscribers(
								tx,
								boardId,
								published,
								api.conversationId,
							);
							for (const [recipient, conversationId] of idle) {
								if (
									participants?.has(api.conversationId) &&
									participants.has(conversationId) &&
									explicit.has(recipient)
								) {
									wakeTargets.push({
										conversationId,
										threadId: published.threadId,
										content: noticeContent,
										requestId: `${requestId}:wake:${conversationId}`,
									});
								}
							}
							return {
								...(status ? { status } : {}),
								seq: published.seq,
								messageId: published.messageId,
								threadId: published.threadId,
								swarmWakeQueued: wakeTargets.length,
							};
						}
						case "subscribe":
						case "unsubscribe": {
							if (!hasBoard) throw new Error("Board has no posts yet");
							if (
								Boolean(args.channel?.trim()) === Boolean(args.thread?.trim())
							) {
								throw new Error(
									`board ${args.action} requires exactly one channel or thread`,
								);
							}
							const index = await tx.doc(BoardIndex, boardId, null);
							const target = args.thread
								? `thread:${resolveThreadRoot(index, args.thread).thread_id}`
								: `channel:${args.channel}`;
							const enabled = args.action === "subscribe";
							const existing = index.subscriptions.find(
								(s) => s.target === target && s.agent === agentName,
							);
							if (
								!args.thread &&
								!index.channels.some((c) => c.name === args.channel)
							)
								throw new Error("Board channel not found");
							if (existing) existing.enabled = enabled;
							else
								index.subscriptions.push({ target, agent: agentName, enabled });
							return { target, agent: agentName, enabled };
						}
					}
				},
				context,
			);

			// Recheck LiveDoc right before submitting wakes so we never double-wake a run that just started.
			const harness = options.getHarness();
			if (harness && wakeTargets.length > 0) {
				for (const target of wakeTargets) {
					const shouldWake = await harness.commit(async (tx) => {
						const participants = await options.participants(
							tx,
							boardId,
							target.threadId,
						);
						if (
							!participants.has(api.conversationId) ||
							!participants.has(target.conversationId)
						)
							return false;
						const live = await tx.doc(LiveDoc, target.conversationId);
						if (live.run?.inputs[0] !== undefined) {
							const notices = await tx.doc(BoardNotices, target.conversationId);
							notices.pending[target.requestId] = {
								input: live.run.inputs[0],
								content: target.content,
								boardId,
								messageId: target.requestId,
							};
							return false;
						}
						return true;
					}, context);
					if (!shouldWake) continue;
					const conv = await harness.conversation(
						target.conversationId,
						context,
					);
					if (!conv) continue;
					try {
						await conv.submit(
							{
								type: "input",
								whenBusy: "reject",
								content: target.content,
								requestId: target.requestId,
							},
							context,
						);
					} catch (error) {
						if (!(error instanceof ConversationBusy)) throw error;
					}
				}
				harness.resume();
			}

			if (
				args.action === "post" ||
				args.action === "reply" ||
				args.action === "status"
			) {
				options.onChange();
			}
			return jsonResult(value);
		},
	});
}
