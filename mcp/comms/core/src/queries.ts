import { fastCaseFold } from "./case-fold.ts";
import { type BoardParams, required } from "./contract.ts";
import {
	assertCursorKeys,
	BROWSE_PAGE_LIMIT,
	compactPreview,
	countCodePoints,
	decodeCursor,
	encodeCursor,
	fullPost,
	metadata,
	POST_COLUMNS,
	type PostRecord,
	PREVIEW_CHARS,
	packPage,
	readCursorInt,
	sliceStringToFitBytes,
} from "./paging.ts";
import { MAX_BROWSE_BYTES, MAX_READ_BYTES } from "./response.ts";
import { searchBoard } from "./search.ts";
import type { BoardStore } from "./store.ts";
import { summaryPreview } from "./summaries.ts";

type PostWithSeq = PostRecord & { seq: number };

function formatThreadCards(
	store: BoardStore,
	board: string,
	roots: readonly PostRecord[],
) {
	if (!roots.length) return [];
	const threadIds = roots.map((root) => root.message_id);
	const placeholders = threadIds.map(() => "?").join(",");
	const summaries = store.summaries.getMany(board, threadIds);
	const statuses = store.threadStatuses(board, threadIds);
	const statsRows = store.db
		.prepare(
			`SELECT root,
			COUNT(CASE WHEN id<>root THEN 1 END) AS reply_count,
			MAX(seq) AS latest_seq,
			MAX(CASE WHEN id<>root THEN seq END) AS latest_reply_seq
			FROM posts WHERE board_id=? AND root IN (${placeholders}) GROUP BY root`,
		)
		.all(board, ...threadIds) as {
		root: string;
		reply_count: number;
		latest_seq: number | null;
		latest_reply_seq: number | null;
	}[];
	const statsByRoot = new Map(statsRows.map((row) => [row.root, row]));
	const seqsToFetch = new Set<number>();
	for (const root of roots) {
		const stats = statsByRoot.get(root.message_id);
		if (!stats) continue;
		if (stats.latest_seq !== null) seqsToFetch.add(stats.latest_seq);
		if (!summaries.has(root.message_id) && stats.latest_reply_seq !== null)
			seqsToFetch.add(stats.latest_reply_seq);
	}
	const postsBySeq = new Map<number, PostWithSeq>();
	if (seqsToFetch.size > 0) {
		const seqList = [...seqsToFetch];
		const seqPlaceholders = seqList.map(() => "?").join(",");
		const fetched = store.db
			.prepare(
				`SELECT seq,${POST_COLUMNS} FROM posts WHERE seq IN (${seqPlaceholders})`,
			)
			.all(...seqList) as unknown as PostWithSeq[];
		for (const post of fetched) postsBySeq.set(post.seq, post);
	}
	return roots.map((root) => {
		const summary = summaries.get(root.thread_id);
		const stats = statsByRoot.get(root.message_id);
		const reply =
			!summary &&
			stats?.latest_reply_seq !== null &&
			stats?.latest_reply_seq !== undefined
				? postsBySeq.get(stats.latest_reply_seq)
				: undefined;
		const count = stats?.reply_count ?? 0;
		const latestActivity =
			(stats?.latest_seq !== null && stats?.latest_seq !== undefined
				? postsBySeq.get(stats.latest_seq)?.created_at
				: undefined) ?? root.created_at;
		const status = statuses.get(root.message_id) ?? { status: "open" as const };
		return {
			thread_id: root.message_id,
			channel_name: root.channel_name,
			...status,
			...(summary
				? { summary: summaryPreview(summary, PREVIEW_CHARS) }
				: {
						root_post: compactPreview(root, PREVIEW_CHARS, [
							"channel_name",
							"thread_id",
						]),
					}),
			reply_count: count,
			last_activity_at: latestActivity,
			...(summary || !reply
				? {}
				: {
						latest_reply: compactPreview(reply, PREVIEW_CHARS, [
							"channel_name",
							"thread_id",
						]),
					}),
		};
	});
}

function queryList(
	store: BoardStore,
	ownBoard: string | undefined,
	params: BoardParams,
): Record<string, unknown> {
	const cursor = decodeCursor(params.cursor);
	assertCursorKeys(cursor, ["offset"]);
	const offset = readCursorInt(cursor, "offset", 0) ?? 0;

	if (params.of === "boards") {
		const rows = store.all<{
			board_id: string;
			owner_folder: string;
			created_at: string;
			last_activity_at: string;
			channel_count: number;
			message_count: number;
		}>(
			`SELECT b.board_id,b.owner_folder,b.created_at,
			COALESCE((SELECT created_at FROM posts p WHERE p.board_id=b.board_id ORDER BY seq DESC LIMIT 1),(SELECT created_at FROM channels c WHERE c.board_id=b.board_id ORDER BY substr(created_at,1,16) DESC,name DESC LIMIT 1),b.created_at) AS last_activity_at,
			(SELECT COUNT(*) FROM channels c WHERE c.board_id=b.board_id) AS channel_count,
			(SELECT COUNT(*) FROM posts p WHERE p.board_id=b.board_id) AS message_count
			FROM boards b ORDER BY substr(last_activity_at,1,16) DESC,(SELECT MAX(seq) FROM posts p WHERE p.board_id=b.board_id) DESC,board_id DESC LIMIT ? OFFSET ?`,
			BROWSE_PAGE_LIMIT + 1,
			offset,
		);
		return packPage(
			rows
				.slice(0, BROWSE_PAGE_LIMIT)
				.map((row) => ({ ...row, current: row.board_id === ownBoard })),
			BROWSE_PAGE_LIMIT,
			rows.length > BROWSE_PAGE_LIMIT,
			MAX_BROWSE_BYTES,
			(returned) => ({ offset: offset + returned }),
		);
	}

	const board = required(params.board ?? ownBoard, "board");
	if (params.of === "channels") {
		const rows = store.all<{
			channel_name: string;
			created_at: string;
			created_by: string;
			message_count: number;
			last_message_id: string | null;
		}>(
			`SELECT c.name AS channel_name,c.created_at,c.author AS created_by,
			(SELECT COUNT(*) FROM posts p WHERE p.board_id=c.board_id AND p.channel=c.name) AS message_count,
			(SELECT id FROM posts p WHERE p.board_id=c.board_id AND p.channel=c.name ORDER BY seq DESC LIMIT 1) AS last_message_id
			FROM channels c WHERE c.board_id=? AND instr(c.name_search,?)>0 ORDER BY
			COALESCE((SELECT substr(created_at,1,16) FROM posts p WHERE p.board_id=c.board_id AND p.channel=c.name ORDER BY seq DESC LIMIT 1),substr(c.created_at,1,16)) DESC,
			(SELECT MAX(seq) FROM posts p WHERE p.board_id=c.board_id AND p.channel=c.name) DESC,c.name DESC LIMIT ? OFFSET ?`,
			board,
			fastCaseFold(params.query ?? ""),
			BROWSE_PAGE_LIMIT + 1,
			offset,
		);
		return packPage(
			rows.slice(0, BROWSE_PAGE_LIMIT),
			BROWSE_PAGE_LIMIT,
			rows.length > BROWSE_PAGE_LIMIT,
			MAX_BROWSE_BYTES,
			(returned) => ({ offset: offset + returned }),
		);
	}

	const isOverview =
		params.of === undefined &&
		params.channel === undefined &&
		params.query === undefined &&
		params.cursor === undefined;
	if (isOverview) {
		const channelRows = store.all<{
			channel: string;
			messages: number;
			last_activity_at: string;
		}>(
			`SELECT c.name AS channel,
			(SELECT COUNT(*) FROM posts p WHERE p.board_id=c.board_id AND p.channel=c.name) AS messages,
			COALESCE((SELECT created_at FROM posts p WHERE p.board_id=c.board_id AND p.channel=c.name ORDER BY seq DESC LIMIT 1),c.created_at) AS last_activity_at
			FROM channels c WHERE c.board_id=?
			ORDER BY substr(last_activity_at,1,16) DESC,(SELECT MAX(seq) FROM posts p WHERE p.board_id=c.board_id AND p.channel=c.name) DESC,c.name DESC LIMIT 30`,
			board,
		);
		const rootRows = store.all<PostRecord>(
			`SELECT ${POST_COLUMNS} FROM posts r WHERE r.board_id=? AND r.id=r.root
			ORDER BY (SELECT MAX(seq) FROM posts p WHERE p.board_id=r.board_id AND p.root=r.id) DESC,r.seq DESC LIMIT 17`,
			board,
		);
		const cards = formatThreadCards(store, board, rootRows.slice(0, 16));
		const threads: typeof cards = [];
		const baseShellBytes = Buffer.byteLength(
			JSON.stringify({ channels: channelRows, threads: [] }),
		);
		const moreKeyPrefixBytes = Buffer.byteLength(
			',"has_more":true,"next_cursor":""',
		);
		let threadsBytes = 0;
		for (const card of cards) {
			const nextCount = threads.length + 1;
			const cardBytes = Buffer.byteLength(JSON.stringify(card));
			const nextThreadsBytes =
				threadsBytes + (threads.length > 0 ? 1 : 0) + cardBytes;
			const more = rootRows.length > 16 || nextCount < cards.length;
			const extraBytes = more
				? moreKeyPrefixBytes + encodeCursor({ offset: nextCount }).length
				: 0;
			if (
				threads.length > 0 &&
				baseShellBytes + nextThreadsBytes + extraBytes > MAX_BROWSE_BYTES
			)
				break;
			threadsBytes = nextThreadsBytes;
			threads.push(card);
		}
		const has_more = rootRows.length > 16 || threads.length < cards.length;
		return {
			channels: channelRows,
			threads,
			...(has_more
				? {
						has_more: true,
						next_cursor: encodeCursor({ offset: threads.length }),
					}
				: {}),
		};
	}

	const clauses = ["r.board_id=?", "r.id=r.root"];
	const args: (string | number)[] = [board];
	if (params.channel !== undefined) {
		const channel = store.channel(board, params.channel);
		clauses.push("r.channel=?");
		args.push(channel.channel_name);
	}
	if (params.query !== undefined) {
		const folded = fastCaseFold(params.query);
		if (store.summaries.available) {
			clauses.push(
				"(instr(r.body_search,?)>0 OR EXISTS(SELECT 1 FROM thread_summaries s WHERE s.board_id=r.board_id AND s.thread_id=r.id AND instr(s.body_search,?)>0))",
			);
			args.push(folded, folded);
		} else {
			clauses.push("instr(r.body_search,?)>0");
			args.push(folded);
		}
	}
	const roots = store.all<PostRecord>(
		`SELECT ${POST_COLUMNS} FROM posts r WHERE ${clauses.join(" AND ")}
		ORDER BY (SELECT MAX(seq) FROM posts p WHERE p.board_id=r.board_id AND p.root=r.id) DESC,r.seq DESC LIMIT ? OFFSET ?`,
		...args,
		BROWSE_PAGE_LIMIT + 1,
		offset,
	);
	const cards = formatThreadCards(
		store,
		board,
		roots.slice(0, BROWSE_PAGE_LIMIT),
	);
	return packPage(
		cards,
		BROWSE_PAGE_LIMIT,
		roots.length > BROWSE_PAGE_LIMIT,
		MAX_BROWSE_BYTES,
		(returned) => ({ offset: offset + returned }),
	);
}

function sliceMonsterPostPage(
	store: BoardStore,
	board: string,
	root: PostWithSeq,
	replyCount: number,
	target: PostWithSeq,
	charOffset: number,
	roomBytes: number,
) {
	const totalChars = countCodePoints(target.text);
	if (charOffset >= totalChars) throw new Error("Invalid cursor");
	const slice = sliceStringToFitBytes(target.text, charOffset, roomBytes);
	const stillMoreInPost = slice.hasMore;
	const olderReplies =
		target.seq === root.seq
			? replyCount
			: (store.one<{ n: number }>(
					"SELECT COUNT(*) AS n FROM posts WHERE board_id=? AND root=? AND id<>root AND seq<?",
					board,
					root.thread_id,
					target.seq,
				)?.n ?? 0);
	const nextCursor = stillMoreInPost
		? { post_seq: target.seq, char_offset: slice.nextOffset }
		: olderReplies > 0
			? {
					before_seq:
						target.seq === root.seq ? Number.MAX_SAFE_INTEGER : target.seq,
				}
			: undefined;
	return {
		view: "full",
		thread_id: root.thread_id,
		channel_name: root.channel_name,
		...store.publicThreadStatus(board, root.thread_id),
		reply_count: replyCount,
		results: [
			{
				...metadata(target),
				text: slice.text,
				offset_chars: charOffset,
				n_chars: totalChars,
				...(stillMoreInPost ? { truncated: true } : {}),
			},
		],
		...(olderReplies > 0 ? { remaining_replies: olderReplies } : {}),
		...(nextCursor
			? { has_more: true, next_cursor: encodeCursor(nextCursor) }
			: {}),
	};
}

function queryRead(
	store: BoardStore,
	board: string,
	params: BoardParams,
): Record<string, unknown> {
	const cursorObj = decodeCursor(params.cursor);
	const root = store.resolveRootWithSeq(
		board,
		required(params.thread, "thread"),
	);
	const replyCount =
		store.one<{ n: number }>(
			"SELECT COUNT(*) AS n FROM posts WHERE board_id=? AND root=? AND id<>root",
			board,
			root.thread_id,
		)?.n ?? 0;
	const status = store.publicThreadStatus(board, root.thread_id);
	const summary = params.full
		? undefined
		: store.summaries.get(board, root.thread_id);
	if (summary) {
		assertCursorKeys(cursorObj, ["offset"]);
		const offset = readCursorInt(cursorObj, "offset", 0) ?? 0;
		const {
			text,
			provider: _provider,
			model: _model,
			reasoning: _reasoning,
			has_newer_posts,
			...summaryMeta
		} = summary;
		const budgetBytes = MAX_READ_BYTES - 1500;
		if (
			offset === 0 &&
			Buffer.byteLength(JSON.stringify(text)) <= budgetBytes
		) {
			return {
				view: "summary",
				thread_id: root.thread_id,
				channel_name: root.channel_name,
				...status,
				reply_count: replyCount,
				root_post: metadata(root),
				summary: {
					...summaryMeta,
					...(has_newer_posts ? { has_newer_posts } : {}),
					text,
				},
			};
		}
		const totalChars = countCodePoints(text);
		if (offset >= totalChars) throw new Error("Invalid cursor");
		const slice = sliceStringToFitBytes(text, offset, budgetBytes);
		const hasMore = slice.hasMore;
		return {
			view: "summary",
			thread_id: root.thread_id,
			channel_name: root.channel_name,
			...status,
			reply_count: replyCount,
			root_post: metadata(root),
			summary: {
				...summaryMeta,
				...(has_newer_posts ? { has_newer_posts } : {}),
				text: slice.text,
				offset_chars: offset,
				n_chars: totalChars,
				...(hasMore ? { truncated: true } : {}),
			},
			...(hasMore
				? {
						has_more: true,
						next_cursor: encodeCursor({ offset: slice.nextOffset }),
					}
				: {}),
		};
	}

	assertCursorKeys(cursorObj, ["before_seq", "post_seq", "char_offset"]);
	if (
		cursorObj !== undefined &&
		("post_seq" in cursorObj || "char_offset" in cursorObj)
	) {
		assertCursorKeys(cursorObj, ["post_seq", "char_offset"]);
		const postSeq = readCursorInt(cursorObj, "post_seq", 1);
		const charOffset = readCursorInt(cursorObj, "char_offset", 0);
		if (postSeq === undefined || charOffset === undefined)
			throw new Error("Invalid cursor");
		const target = store.one<PostWithSeq>(
			`SELECT seq,${POST_COLUMNS} FROM posts WHERE board_id=? AND root=? AND seq=?`,
			board,
			root.thread_id,
			postSeq,
		);
		if (!target) throw new Error("Post not found for cursor");
		return sliceMonsterPostPage(
			store,
			board,
			root,
			replyCount,
			target,
			charOffset,
			MAX_READ_BYTES - 1500,
		);
	}

	const beforeSeq = readCursorInt(cursorObj, "before_seq", 1);
	if (beforeSeq === undefined) {
		const rootObj = fullPost(root);
		if (Buffer.byteLength(JSON.stringify(rootObj)) > MAX_READ_BYTES - 2000) {
			const totalChars = countCodePoints(root.text);
			const slice = sliceStringToFitBytes(root.text, 0, MAX_READ_BYTES - 2000);
			return {
				view: "full",
				thread_id: root.thread_id,
				channel_name: root.channel_name,
				...status,
				reply_count: replyCount,
				root_post: {
					...metadata(root),
					text: slice.text,
					offset_chars: 0,
					n_chars: totalChars,
					truncated: true,
				},
				results: [],
				...(replyCount > 0 ? { remaining_replies: replyCount } : {}),
				has_more: true,
				next_cursor: encodeCursor({
					post_seq: root.seq,
					char_offset: slice.nextOffset,
				}),
			};
		}

		const replies = store.all<PostWithSeq>(
			`SELECT seq,${POST_COLUMNS} FROM posts WHERE board_id=? AND root=? AND id<>root ORDER BY seq DESC LIMIT 200`,
			board,
			root.thread_id,
		);
		const base = {
			view: "full",
			thread_id: root.thread_id,
			channel_name: root.channel_name,
			...status,
			reply_count: replyCount,
			root_post: rootObj,
		};
		const includedDesc: PostWithSeq[] = [];
		const formattedDesc: ReturnType<typeof fullPost>[] = [];
		const baseEmptyBytes = Buffer.byteLength(
			JSON.stringify({
				...base,
				results: [],
				remaining_replies: replyCount,
				has_more: true,
				next_cursor: "",
			}),
		);
		let resultsBytes = 0;
		for (const reply of replies) {
			const formatted = fullPost(reply, ["channel_name", "thread_id"]);
			const itemBytes = Buffer.byteLength(JSON.stringify(formatted));
			const nextResultsBytes =
				resultsBytes + (includedDesc.length > 0 ? 1 : 0) + itemBytes;
			const cursorLen = encodeCursor({ before_seq: reply.seq }).length;
			if (baseEmptyBytes + cursorLen + nextResultsBytes > MAX_READ_BYTES) break;
			resultsBytes = nextResultsBytes;
			includedDesc.push(reply);
			formattedDesc.push(formatted);
		}
		if (includedDesc.length === 0 && replies.length > 0) {
			const firstReply = replies[0]!;
			const emptyBytes = Buffer.byteLength(
				JSON.stringify({
					...base,
					results: [],
					remaining_replies: replyCount,
					has_more: true,
					next_cursor: encodeCursor({
						post_seq: firstReply.seq,
						char_offset: 65536,
					}),
				}),
			);
			const room = MAX_READ_BYTES - emptyBytes - 400;
			if (room >= 4000) {
				const totalChars = countCodePoints(firstReply.text);
				const slice = sliceStringToFitBytes(firstReply.text, 0, room);
				const olderCount = replyCount - 1;
				return {
					...base,
					results: [
						{
							...metadata(firstReply),
							text: slice.text,
							offset_chars: 0,
							n_chars: totalChars,
							truncated: true,
						},
					],
					...(olderCount > 0 ? { remaining_replies: olderCount } : {}),
					has_more: true,
					next_cursor: encodeCursor({
						post_seq: firstReply.seq,
						char_offset: slice.nextOffset,
					}),
				};
			}
			return {
				...base,
				results: [],
				remaining_replies: replyCount,
				has_more: true,
				next_cursor: encodeCursor({ before_seq: firstReply.seq + 1 }),
			};
		}
		const included = includedDesc.reverse();
		const oldestSeq = included[0]?.seq;
		const olderCount =
			oldestSeq !== undefined
				? (store.one<{ n: number }>(
						"SELECT COUNT(*) AS n FROM posts WHERE board_id=? AND root=? AND id<>root AND seq<?",
						board,
						root.thread_id,
						oldestSeq,
					)?.n ?? 0)
				: 0;
		return {
			...base,
			results: formattedDesc.reverse(),
			...(olderCount > 0
				? {
						remaining_replies: olderCount,
						has_more: true,
						next_cursor: encodeCursor({ before_seq: oldestSeq }),
					}
				: {}),
		};
	}

	const replies = store.all<PostWithSeq>(
		`SELECT seq,${POST_COLUMNS} FROM posts WHERE board_id=? AND root=? AND id<>root AND seq<? ORDER BY seq DESC LIMIT 200`,
		board,
		root.thread_id,
		beforeSeq,
	);
	const base = {
		view: "full",
		thread_id: root.thread_id,
		channel_name: root.channel_name,
		...status,
		reply_count: replyCount,
	};
	const includedDesc: PostWithSeq[] = [];
	const formattedDesc: ReturnType<typeof fullPost>[] = [];
	const baseEmptyBytes = Buffer.byteLength(
		JSON.stringify({
			...base,
			results: [],
			remaining_replies: replyCount,
			has_more: true,
			next_cursor: "",
		}),
	);
	let resultsBytes = 0;
	for (const reply of replies) {
		const formatted = fullPost(reply, ["channel_name", "thread_id"]);
		const itemBytes = Buffer.byteLength(JSON.stringify(formatted));
		const nextResultsBytes =
			resultsBytes + (includedDesc.length > 0 ? 1 : 0) + itemBytes;
		const cursorLen = encodeCursor({ before_seq: reply.seq }).length;
		if (baseEmptyBytes + cursorLen + nextResultsBytes > MAX_READ_BYTES) break;
		resultsBytes = nextResultsBytes;
		includedDesc.push(reply);
		formattedDesc.push(formatted);
	}
	if (includedDesc.length === 0 && replies.length > 0) {
		return sliceMonsterPostPage(
			store,
			board,
			root,
			replyCount,
			replies[0]!,
			0,
			MAX_READ_BYTES - 1500,
		);
	}
	const included = includedDesc.reverse();
	const oldestSeq = included[0]?.seq;
	const olderCount =
		oldestSeq !== undefined
			? (store.one<{ n: number }>(
					"SELECT COUNT(*) AS n FROM posts WHERE board_id=? AND root=? AND id<>root AND seq<?",
					board,
					root.thread_id,
					oldestSeq,
				)?.n ?? 0)
			: 0;
	return {
		...base,
		results: formattedDesc.reverse(),
		...(olderCount > 0
			? {
					remaining_replies: olderCount,
					has_more: true,
					next_cursor: encodeCursor({ before_seq: oldestSeq }),
				}
			: {}),
	};
}

export function queryBoard(
	store: BoardStore,
	ownBoard: string | undefined,
	params: BoardParams,
): Record<string, unknown> {
	if (params.action === "list") return queryList(store, ownBoard, params);
	const board = required(params.board ?? ownBoard, "board");
	if (params.action === "read") return queryRead(store, board, params);
	if (params.action === "search") return searchBoard(store, board, params);
	throw new Error(`Unsupported board read: ${params.action}`);
}
