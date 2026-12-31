import {
	Button,
	IconButton,
	Input,
	Modal,
	Tooltip,
} from "@earendil-works/elanor-react";
import type { FacetSelf } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	ArrowUpwardIcon,
	CheckIcon,
	ConfirmPopover,
	CloseIcon,
	ErrorLine,
	StopCircleIcon,
	useAction,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import {
	composerPart,
	type SessionPartProps,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { type ComponentProps, useState } from "react";
import { Polls } from "./contract.ts";
import { streamingToolkitPlugin } from "./plugin.ts";
import styles from "./poll.module.css";

export const pollMessages = streamingToolkitPlugin.messages({
	en: {
		create: "Create poll",
		start: "Start poll",
		active: "Poll in progress",
		cancel: "Cancel",
		question: "Question",
		option: (n: number) => "Option " + n,
		add: "Add option",
		remove: "Remove last option",
		range: "Enter 1 to 60 minutes.",
		minutes: "Duration (minutes)",
		duplicate: "Each option needs a different name.",
		close: "Close poll",
		send: "Send results to agent",
		sent: "Results sent to agent",
		confirm: "Post the final counts as a message from you in this chat?",
		closed: "Closed",
		until: (time: string) => "Closes at " + time,
		votes: (n: number) => (n === 1 ? "1 vote" : n + " votes"),
		failed: "Could not update the poll.",
	},
});

export function registerPolls(self: FacetSelf) {
	composerPart(self, {
		slot: "footer",
		part: streamingToolkitPlugin.id("poll"),
		component: ({ where }) =>
			where.session && where.conversation ? (
				<PollLauncher
					key={where.session + ":" + where.conversation}
					session={where.session}
					conversation={where.conversation}
				/>
			) : null,
	});
}

function Tool({
	label,
	...props
}: ComponentProps<typeof IconButton> & { label: string }) {
	return (
		<Tooltip.Root>
			<Tooltip.Trigger
				render={
					<IconButton
						type="button"
						hierarchy="tertiary"
						aria-label={label}
						{...props}
					/>
				}
			/>
			<Tooltip.Portal>
				<Tooltip.Positioner side="top">
					<Tooltip.Popup>{label}</Tooltip.Popup>
				</Tooltip.Positioner>
			</Tooltip.Portal>
		</Tooltip.Root>
	);
}

function usePoll({ session, conversation }: SessionPartProps) {
	const hold = useHeld(Polls, { session, conversation }, ["poll"]);
	return hold.kind === "ready" ? hold.held : undefined;
}

function PollLauncher(props: SessionPartProps) {
	const held = usePoll(props);
	const { t } = useMessages(pollMessages);
	const [open, setOpen] = useState(false);
	const send = held?.can.send;
	if (!send || !held.can.read) return null;
	const active = !!held.data.poll && !held.data.poll.closed;
	return (
		<>
			<Tool
				label={t(active ? "active" : "create")}
				className={styles["launcher"]}
				aria-haspopup="dialog"
				disabled={active}
				focusableWhenDisabled
				onClick={() => setOpen(true)}
			>
				<svg
					aria-hidden="true"
					width="18"
					height="18"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					strokeWidth="2"
					strokeLinecap="round"
				>
					<path d="M5 19V9m7 10V4m7 15v-6" />
				</svg>
			</Tool>
			{open && <PollDialog held={held} onClose={() => setOpen(false)} />}
		</>
	);
}

type PollHeld = NonNullable<ReturnType<typeof usePoll>>;
function PollDialog({
	held,
	onClose,
}: {
	held: PollHeld;
	onClose: () => void;
}) {
	const { t } = useMessages(pollMessages);
	const action = useAction(held);
	const [size, setSize] = useState(2);
	const [duplicate, setDuplicate] = useState(false);
	const send = held.can.send;
	const active = held.data.poll && !held.data.poll.closed;
	return (
		<Modal.Root
			open
			onOpenChange={(next) => {
				if (!next && !action.pending) onClose();
			}}
		>
			<Modal.Portal>
				<Modal.Backdrop />
				<Modal.Viewport>
					<Modal.Popup>
						<Modal.Body>
							<form
								className={styles["form"]}
								onSubmit={(e) => {
									e.preventDefault();
									e.stopPropagation();
									if (!send || active || action.pending) return;
									const data = new FormData(e.currentTarget);
									const question = String(data.get("question")).trim();
									const options = data
										.getAll("option")
										.map((value) => String(value).trim());
									const minutes = Number(data.get("minutes"));
									if (
										new Set(options.map((value) => value.toLowerCase()))
											.size !== options.length
									) {
										setDuplicate(true);
										return;
									}
									void action.run(async (ctx) => {
										if (
											!(await send.create({ question, options, minutes }, ctx))
										)
											throw new Error(t("failed"));
										onClose();
									});
								}}
							>
								<div className={styles["row"]}>
									<Modal.Title>{t("create")}</Modal.Title>
									<Tool
										label={t("cancel")}
										disabled={action.pending}
										onClick={onClose}
									>
										<CloseIcon />
									</Tool>
								</div>
								<label>
									{t("question")}
									<Input
										name="question"
										maxLength={240}
										required
										pattern=".*\S.*"
									/>
								</label>
								{Array.from({ length: size }, (_, i) => (
									<Input
										key={i}
										name="option"
										aria-label={t("option", i + 1)}
										placeholder={t("option", i + 1)}
										required
										maxLength={100}
										pattern=".*\S.*"
										onChange={() => setDuplicate(false)}
									/>
								))}
								{duplicate && <ErrorLine text={t("duplicate")} />}
								<div className={styles["row"]}>
									<label>
										{t("minutes")}
										<Input
											name="minutes"
											inputMode="numeric"
											pattern="[1-9]|[1-5][0-9]|60"
											title={t("range")}
											required
											defaultValue="5"
										/>
									</label>
									<div>
										<Tool
											label={t("remove")}
											disabled={size === 2}
											onClick={() => {
												setSize(size - 1);
												setDuplicate(false);
											}}
										>
											<CloseIcon />
										</Tool>
										<Tool
											label={t("add")}
											disabled={size === 6}
											onClick={() => setSize(size + 1)}
										>
											<AddIcon />
										</Tool>
									</div>
								</div>
								{active && <ErrorLine text={t("active")} />}
								{action.error && <ErrorLine text={action.error} />}
								<Button type="submit" disabled={!!active || action.pending}>
									{t("start")}
								</Button>
							</form>
						</Modal.Body>
					</Modal.Popup>
				</Modal.Viewport>
			</Modal.Portal>
		</Modal.Root>
	);
}

export function PollStrip(props: SessionPartProps) {
	const held = usePoll(props);
	const poll = held?.data.poll;
	return held?.can.read && poll ? <Results key={poll.id} held={held} /> : null;
}

function Results({ held }: { held: PollHeld }) {
	const { t } = useMessages(pollMessages);
	const action = useAction(held);
	const { read, send } = held.can;
	const poll = held.data.poll;
	if (!read || !poll) return null;
	const { id, question, options, counts, choice, closed, sent, closesAt } =
		poll;
	const total = counts.reduce((sum, n) => sum + n, 0);
	const time = new Date(closesAt).toLocaleTimeString(undefined, {
		hour: "numeric",
		minute: "2-digit",
	});
	return (
		<section
			data-audience-poll=""
			aria-label={question}
			className={styles["strip"]}
		>
			<div className={styles["row"]}>
				<strong>{question}</strong>
				<output>
					{t("votes", total)} · {closed ? t("closed") : t("until", time)}
				</output>
				{send &&
					(!closed ? (
						<Tool
							label={t("close")}
							disabled={action.pending}
							onClick={() =>
								void action.run(async (ctx) => {
									if (!(await send.close({ id }, ctx)))
										throw new Error(t("failed"));
								})
							}
						>
							<StopCircleIcon />
						</Tool>
					) : sent ? (
						<span>{t("sent")}</span>
					) : (
						<ConfirmPopover
							title={question}
							text={t("confirm")}
							act={t("send")}
							onConfirm={async (ctx) => {
								if (!(await send.sendResults({ id }, ctx)))
									throw new Error(t("failed"));
							}}
							trigger={
								<IconButton
									type="button"
									hierarchy="tertiary"
									title={t("send")}
									aria-label={t("send")}
								>
									<ArrowUpwardIcon />
								</IconButton>
							}
						/>
					))}
			</div>
			<div className={styles["options"]}>
				{options.map((option, i) => {
					const count = counts[i] ?? 0;
					return (
						<button
							type="button"
							key={option}
							aria-pressed={choice === i}
							disabled={closed || action.pending}
							onClick={() => {
								if (choice !== i)
									void action.run(async (ctx) => {
										if (!(await read.vote({ id, option: i }, ctx)))
											throw new Error(t("failed"));
									});
							}}
						>
							<span
								aria-hidden="true"
								className={styles["bar"]}
								style={{ width: (100 * count) / (total || 1) + "%" }}
							/>
							{choice === i && <CheckIcon />}
							<span>{option}</span>
							<b>{count}</b>
						</button>
					);
				})}
			</div>
			{action.error && <ErrorLine text={action.error} />}
		</section>
	);
}
