import {
	CheckIcon,
	ErrorLine,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import type { PollSpec } from "../contract.ts";
import { useFeed } from "./context.tsx";
import { webMessages } from "./messages.ts";
import styles from "./post.module.css";

function formatRemaining(ms: number): string {
	const totalMinutes = Math.max(0, Math.ceil(ms / 60_000));
	if (totalMinutes <= 1) return "< 1m";
	const days = Math.floor(totalMinutes / 1440);
	const hours = Math.floor((totalMinutes % 1440) / 60);
	const mins = totalMinutes % 60;
	if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
	if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
	return `${mins}m`;
}

export function PollView({
	canParticipate,
	postId,
	poll,
	counts: initialCounts,
	mine: initialMine,
}: {
	readonly canParticipate: boolean;
	readonly postId: string;
	readonly poll: PollSpec;
	readonly counts?: Readonly<Record<string, number>>;
	readonly mine?: readonly string[];
}) {
	const { t } = useMessages(webMessages);
	const { api, apiHeld } = useFeed();
	const action = useAction(apiHeld);
	const [override, setOverride] = useState<{
		readonly postId: string;
		readonly baseCounts: typeof initialCounts;
		readonly baseMine: typeof initialMine;
		readonly counts: Readonly<Record<string, number>>;
		readonly mine: readonly string[];
	} | null>(null);
	const [now, setNow] = useState(() => Date.now());

	const expiresAt = poll.expiresAt;
	const ended = expiresAt !== undefined && now >= expiresAt;

	useEffect(() => {
		if (expiresAt === undefined || ended) return;
		const timer = window.setInterval(() => setNow(Date.now()), 30_000);
		return () => window.clearInterval(timer);
	}, [ended, expiresAt]);

	const currentVote =
		override?.postId === postId &&
		override.baseCounts === initialCounts &&
		override.baseMine === initialMine
			? override
			: null;
	const counts = currentVote?.counts ?? initialCounts ?? {};
	const mine = currentVote?.mine ?? initialMine ?? [];

	const total = Object.values(counts).reduce<number>(
		(sum, n) => sum + (typeof n === "number" ? n : 0),
		0,
	);
	const hasVoted = mine.length > 0;
	const showResults = hasVoted || ended;
	const maxCount =
		ended && total > 0
			? Math.max(0, ...poll.options.map((opt) => counts[opt.id] ?? 0))
			: 0;

	const vote = async (optionId: string) => {
		if (!canParticipate || ended) return;
		const nextOptions = poll.multi
			? mine.includes(optionId)
				? mine.filter((id) => id !== optionId)
				: [...mine, optionId]
			: mine.includes(optionId)
				? []
				: [optionId];

		const res = await action.overlap((ctx) =>
			api.votePoll({ postId, optionIds: nextOptions }, ctx),
		);
		if (res.kind === "done") {
			setOverride({
				postId,
				baseCounts: initialCounts,
				baseMine: initialMine,
				counts: res.value.counts,
				mine: res.value.mine,
			});
		}
	};

	return (
		<div className={styles["pollBox"]}>
			{poll.question ? (
				<div className={styles["pollQuestion"]}>{poll.question}</div>
			) : null}
			<div className={styles["pollOptions"]}>
				{poll.options.map((option) => {
					const count = counts[option.id] ?? 0;
					const pct = total > 0 ? Math.round((count / total) * 100) : 0;
					const selected = mine.includes(option.id);
					const winner = ended && maxCount > 0 && count === maxCount;
					return (
						<button
							aria-pressed={selected}
							className={styles["pollOption"]}
							data-ended={ended || undefined}
							data-selected={selected || undefined}
							data-winner={winner || undefined}
							disabled={!canParticipate || action.pending || ended}
							key={option.id}
							onClick={() => void vote(option.id)}
							type="button"
						>
							{showResults ? (
								<span
									aria-hidden
									className={styles["pollBar"]}
									data-winner={winner || undefined}
									style={{ width: `${pct}%` }}
								/>
							) : null}
							<span className={styles["pollOptionLabel"]}>
								{selected ? <CheckIcon /> : null}
								<span>{option.label}</span>
							</span>
							{showResults ? (
								<span className={styles["pollPct"]}>{pct}%</span>
							) : null}
						</button>
					);
				})}
			</div>
			<div className={styles["pollMeta"]}>
				<span>{t("votes", total)}</span>
				{expiresAt !== undefined ? (
					<>
						<span>·</span>
						<span>
							{ended
								? t("pollFinalResults")
								: t("pollTimeLeft", formatRemaining(expiresAt - now))}
						</span>
					</>
				) : null}
				{poll.multi ? (
					<>
						<span>·</span>
						<span>{t("multiSelect")}</span>
					</>
				) : null}
			</div>
			{action.error ? <ErrorLine text={action.error} /> : null}
		</div>
	);
}
