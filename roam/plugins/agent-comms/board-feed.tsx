import { IconButton } from "@earendil-works/elanor-react";
import { BACKGROUND_CONTEXT, type SessionId } from "@earendil-works/pi-roam/v1";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
	ArrowUpwardIcon,
	CloseIcon,
	ErrorLine,
	OpenInNewIcon,
	PersonIcon,
	SmartToyIcon,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useOpenConversation } from "@earendil-works/pi-roam/v1/web/transcript";
import { useState, useRef, useLayoutEffect } from "react";
import type { BoardSnapshot } from "./contract.ts";
import { messages } from "./messages.ts";
import css from "./board.module.css";

type Post = BoardSnapshot["posts"][number];
type Agent = BoardSnapshot["agents"][number];
type Delivery = { session: SessionId; thread: string; post: Post };

export function Timestamp({ at }: { at: string }) {
	const date = new Date(at);
	const [day] = useState(() => new Date().toDateString());
	const today = date.toDateString() === day;
	return (
		<time title={date.toLocaleString()} dateTime={at}>
			{today
				? date.toLocaleTimeString(undefined, {
						hour: "2-digit",
						minute: "2-digit",
					})
				: date.toLocaleDateString(undefined, {
						day: "numeric",
						month: "short",
					})}
		</time>
	);
}

export function BoardFeed({
	session,
	thread,
	board,
	canSend,
	seen,
}: {
	session: SessionId;
	thread: string;
	board: BoardSnapshot;
	canSend: boolean;
	seen: ((seq: number) => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const open = useOpenConversation();
	const [forward, setForward] = useState<number>();
	const latest = board.posts.at(-1);
	const last = latest?.seq;
	const previous = useRef(last);
	const scroll = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const node = scroll.current;
		if (node && latest?.mine && previous.current !== last)
			node.scrollTop = node.scrollHeight;
		previous.current = last;
	}, [last, latest?.mine]);
	return (
		<div className={css["scroll"]} ref={scroll}>
			{board.posts.map((post) => {
				const { author, seq } = post;
				const conversation = author.conversation;
				return (
					<article className={css["post"]} key={seq}>
						<div className={css["byline"]}>
							{author.person ? <PersonIcon /> : <SmartToyIcon />}
							{conversation && open ? (
								<button
									className={css["author"]}
									title={t("openConversation")}
									onClick={() => open(conversation)}
								>
									{author.name}
									<OpenInNewIcon />
								</button>
							) : (
								<strong>{author.name}</strong>
							)}
							<Timestamp at={post.at} />
							{canSend && board.agents.length > 0 ? (
								<IconButton
									aria-label={t("sendAgent")}
									title={t("sendAgent")}
									onClick={() => setForward(forward === seq ? undefined : seq)}
								>
									<SmartToyIcon />
								</IconButton>
							) : null}
						</div>
						{post.summary ? <strong>{t("summary")}</strong> : null}
						<div className={css["body"]}>{post.text}</div>
						{forward === seq ? (
							<Forward
								session={session}
								thread={thread}
								post={post}
								agents={board.agents}
								cancel={() => setForward(undefined)}
							/>
						) : null}
					</article>
				);
			})}
			{last !== undefined && seen ? (
				<div
					key={"seen-" + last}
					className={css["end"]}
					ref={(node) => {
						if (!node) return;
						const observer = new IntersectionObserver(([entry]) => {
							if (
								entry?.isIntersecting &&
								document.visibilityState === "visible"
							)
								seen(last);
						});
						const visible = () => {
							observer.disconnect();
							observer.observe(node);
						};
						visible();
						document.addEventListener("visibilitychange", visible);
						return () => {
							observer.disconnect();
							document.removeEventListener("visibilitychange", visible);
						};
					}}
				/>
			) : null}
		</div>
	);
}

function Forward({
	agents,
	cancel,
	...delivery
}: Delivery & { agents: Agent[]; cancel: () => void }) {
	const { t } = useMessages(messages);
	const [key, setKey] = useState("");
	const agent = agents.find((a) => a.conversation === key);
	return (
		<div className={css["tools"]}>
			<select
				aria-label={t("chooseAgent")}
				value={key}
				onChange={(e) => setKey(e.target.value)}
			>
				<option value="">{t("chooseAgent")}</option>
				{agents.map((a) => (
					<option key={a.conversation} value={a.conversation}>
						{a.name}
					</option>
				))}
			</select>
			{agent ? <SendPost key={key} agent={agent} {...delivery} /> : null}
			<IconButton title={t("cancel")} aria-label={t("cancel")} onClick={cancel}>
				<CloseIcon />
			</IconButton>
		</div>
	);
}

const NONE = [] as const;
function SendPost({
	session,
	agent,
	post,
	thread,
}: Delivery & { agent: Agent }) {
	const { t } = useMessages(messages);
	const hold = useHeld(
		AgentConversation,
		{ session, conversation: agent.conversation },
		NONE,
	);
	const submit = hold.kind === "ready" ? hold.held.can.send?.submit : undefined;
	const [requestId] = useState(() => crypto.randomUUID());
	const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
	const [error, setError] = useState<string>();
	async function send() {
		if (!submit) return;
		setState("sending");
		setError(undefined);
		try {
			await submit(
				{
					parts: [
						`Board #${post.seq} from ${post.author.person ? "user" : "agent"}:${post.author.name} (thread ${thread.slice(0, 8)}):\n> ${post.text.replaceAll("\n", "\n> ")}`,
					],
					whenBusy: "followUp",
					requestId,
				},
				BACKGROUND_CONTEXT,
			);
			setState("sent");
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
			setState("idle");
		}
	}
	return (
		<>
			{error ? <ErrorLine text={error} /> : null}
			{state === "sent" ? (
				<output>{t("sent")}</output>
			) : (
				<IconButton
					title={t("sendTo", agent.name)}
					aria-label={t("sendTo", agent.name)}
					disabled={!submit || state === "sending"}
					onClick={() => void send()}
				>
					<ArrowUpwardIcon />
				</IconButton>
			)}
		</>
	);
}
