import { Button, IconButton } from "@earendil-works/elanor-react";
import { BACKGROUND_CONTEXT, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
	ArrowDownwardIcon,
	ArrowUpwardIcon,
	ReplyIcon,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect, useRef, useState } from "react";
import { Timestamp } from "../board/board-feed.tsx";
import type { SwarmPost, SwarmSnapshot } from "../contract.ts";
import { messages } from "../messages.ts";
import type { CrewMember } from "./crew.ts";
import css from "./swarm.module.css";

const NOTHING = [] as const;
const PAGE = 80;
const LONG_POST_CHARS = 500;

/** What the agents say to each other, newest at the end, all of it or one thread's. */
export function BoardTab({
	session,
	conversation,
	swarm,
	crew,
	thread,
	chooseThread,
	publish,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly swarm: SwarmSnapshot;
	readonly crew: readonly CrewMember[];
	readonly thread: string | undefined;
	readonly chooseThread: (thread: string | undefined) => void;
	readonly publish:
		| ((thread: string, text: string) => Promise<boolean>)
		| undefined;
}) {
	const { t } = useMessages(messages);
	const agent = useHeld(AgentConversation, { session, conversation }, NOTHING);
	const submit =
		agent.kind === "ready" ? agent.held.can.send?.submit : undefined;
	const [search, setSearch] = useState("");
	const [shown, setShown] = useState(PAGE);
	const [following, setFollowing] = useState(true);
	const [draft, setDraft] = useState("");
	const feed = useRef<HTMLDivElement>(null);

	const names = new Map(
		crew.map((member) => [member.conversation, member.name]),
	);
	const threads = new Map(swarm.threads.map((row) => [row.id, row]));
	const target = threads.get(thread ?? swarm.swarm.threadId);
	const needle = search.trim().toLowerCase();
	const matching = swarm.posts.filter(
		(post) =>
			(thread === undefined || post.thread === thread) &&
			(!needle ||
				post.text.toLowerCase().includes(needle) ||
				post.author.toLowerCase().includes(needle)),
	);
	const posts = matching.slice(-shown);
	const last = posts.at(-1)?.seq;

	useLayoutEffect(() => {
		if (following && feed.current)
			feed.current.scrollTop = feed.current.scrollHeight;
	}, [following, last, thread]);

	const send = async () => {
		if (!target || !draft.trim()) return;
		if (await publish?.(target.id, draft.trim())) {
			setDraft("");
			setFollowing(true);
		}
	};
	const quote = (post: SwarmPost) =>
		void submit?.(
			{
				parts: [
					`From swarm board #${post.seq} (${post.author}):\n> ${post.text.replaceAll("\n", "\n> ")}`,
				],
				whenBusy: "followUp",
				requestId: `swarm-quote:${post.seq}:${Date.now()}`,
			},
			BACKGROUND_CONTEXT,
		);

	return (
		<>
			<div className={css["filters"]}>
				<select
					aria-label={t("thread")}
					onChange={(event) => chooseThread(event.target.value || undefined)}
					value={thread ?? ""}
				>
					<option value="">{t("allThreads")}</option>
					{swarm.threads.map((row) => (
						<option key={row.id} value={row.id}>
							{row.title}
						</option>
					))}
				</select>
				<input
					aria-label={t("boardSearch")}
					onChange={(event) => setSearch(event.target.value)}
					placeholder={t("boardSearch")}
					type="search"
					value={search}
				/>
			</div>
			<div
				className={css["feed"]}
				data-swarm-feed=""
				onScroll={({ currentTarget: at }) =>
					setFollowing(at.scrollHeight - at.scrollTop - at.clientHeight < 40)
				}
				ref={feed}
			>
				{matching.length > posts.length ? (
					<Button
						density="compact"
						hierarchy="tertiary"
						onClick={() => setShown((count) => count + PAGE)}
					>
						{t("earlier")}
					</Button>
				) : null}
				{posts.length === 0 ? (
					<p className={css["empty"]}>{t("noPosts")}</p>
				) : null}
				{posts.map((post) => (
					<article className={css["post"]} key={post.seq}>
						<header>
							<strong>{post.author}</strong>
							{post.to.length > 0 ? (
								<span>→ {post.to.map((to) => names.get(to)).join(", ")}</span>
							) : null}
							<Timestamp at={post.createdAt} />
							{submit ? (
								<IconButton
									aria-label={t("quoteToAgent")}
									onClick={() => quote(post)}
									title={t("quoteToAgent")}
								>
									<ReplyIcon />
								</IconButton>
							) : null}
						</header>
						{thread === undefined && post.thread !== swarm.swarm.threadId ? (
							<button
								className={css["threadName"]}
								onClick={() => chooseThread(post.thread)}
								type="button"
							>
								{threads.get(post.thread)?.title}
							</button>
						) : null}
						<PostText text={post.text} />
					</article>
				))}
			</div>
			{following ? null : (
				<div className={css["latest"]}>
					<IconButton
						aria-label={t("latest")}
						onClick={() => setFollowing(true)}
						title={t("latest")}
					>
						<ArrowDownwardIcon />
					</IconButton>
				</div>
			)}
			{publish && target?.status === "open" ? (
				<form
					className={css["composer"]}
					onSubmit={(event) => {
						event.preventDefault();
						void send();
					}}
				>
					<input
						aria-label={t("boardPlaceholder")}
						onChange={(event) => setDraft(event.target.value)}
						placeholder={t("boardPlaceholder")}
						value={draft}
					/>
					<IconButton
						aria-label={t("sendPost")}
						disabled={!draft.trim()}
						title={t("sendPost")}
						type="submit"
					>
						<ArrowUpwardIcon />
					</IconButton>
				</form>
			) : null}
		</>
	);
}

function PostText({ text }: { readonly text: string }) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	const long = text.length > LONG_POST_CHARS;
	return (
		<>
			<p>{long && !open ? text.slice(0, LONG_POST_CHARS) + "…" : text}</p>
			{long ? (
				<button
					className={css["threadName"]}
					onClick={() => setOpen(!open)}
					type="button"
				>
					{open ? t("showLess") : t("showMore")}
				</button>
			) : null}
		</>
	);
}
