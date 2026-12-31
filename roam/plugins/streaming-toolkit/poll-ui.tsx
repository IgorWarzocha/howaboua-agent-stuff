import { FloatingPoll } from "./floating-poll.tsx";
import {
	Button,
	IconButton,
	Input,
	Tooltip,
} from "@earendil-works/elanor-react";
import type { FacetSelf } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	createPortal,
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
import {
	type ComponentProps,
	useState,
	useEffect,
	useSyncExternalStore,
} from "react";
import { Polls } from "./contract.ts";
import { streamingToolkitPlugin } from "./plugin.ts";
import styles from "./poll.module.css";

export const pollMessages = streamingToolkitPlugin.messages({
	en: {
		create: "Create poll",
		start: "Start poll",
		active: "Poll in progress",
		cancel: "Cancel",
		minimize: "Minimize poll",
		dismiss: "Dismiss poll",
		reopen: "Show poll",
		title: "Poll",
		choices: "Options",
		question: "Question",
		option: (n: number) => "Option " + n,
		add: "Add option",
		remove: "Remove last option",
		range: "Enter 1 to 60 minutes.",
		minutes: "Duration (minutes)",
		duplicate: "Each option needs a different name.",
		close: "End voting",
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

// The composer and floating panel are separate React roots. Keep dismissal
// local to this page and poll, never in the shared poll or a preference.
const dismissed = new Set<string>();
const changes = new EventTarget();
function subscribe(refresh: () => void) {
	changes.addEventListener("change", refresh);
	return () => changes.removeEventListener("change", refresh);
}
function useDismissed(id: string | undefined) {
	return useSyncExternalStore(subscribe, () => !!id && dismissed.has(id));
}
function setDismissed(id: string, hide: boolean) {
	if (hide) dismissed.add(id);
	else dismissed.delete(id);
	changes.dispatchEvent(new Event("change"));
}

function PollLauncher(props: SessionPartProps) {
	const held = usePoll(props);
	const { t } = useMessages(pollMessages);
	const poll = held?.data.poll;
	const dismissedHere = useDismissed(poll?.id);
	const send = held?.can.send;
	if (!send || !held.can.read) return null;
	const active = poll && (!poll.closed || dismissedHere);
	return (
		<Tool
			label={t(active ? "reopen" : "create")}
			className={styles["launcher"]}
			onClick={(event) => {
				const frame = event.currentTarget.closest(
					"[data-coding-session],[data-transcript-session]",
				);
				const target = frame?.querySelector(
					'section[data-transcript="' + props.conversation + '"]',
				);
				target?.dispatchEvent(new Event(openPanel));
			}}
		>
			<PollIcon />
		</Tool>
	);
}

function PollIcon() {
	return (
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
	);
}

type PollHeld = NonNullable<ReturnType<typeof usePoll>>;
const openPanel = streamingToolkitPlugin.id("open-poll");

export function PollPanel({
	root,
	...props
}: SessionPartProps & { root: Element }) {
	const held = usePoll(props);
	const { t } = useMessages(pollMessages);
	const poll = held?.data.poll;
	const canCreate = !poll || poll.closed;
	const [draft, setDraft] = useState(false);
	const [foldedId, setFoldedId] = useState<string>();
	const dismissedHere = useDismissed(poll?.id);
	const id = poll?.id;
	useEffect(() => {
		function open() {
			setFoldedId(undefined);
			if (id && dismissedHere) setDismissed(id, false);
			setDraft(canCreate && !dismissedHere);
		}
		root.addEventListener(openPanel, open);
		return () => root.removeEventListener(openPanel, open);
	}, [root, canCreate, id, dismissedHere]);
	const creating = draft && !!held?.can.send && canCreate;
	if (!held?.can.read || (!creating && !poll)) return null;
	if (poll && dismissedHere) {
		if (held.can.send) return null;
		// Readers without Send have no composer toolbar. Use their transcript dock.
		const dock = root.parentElement?.querySelector("[data-main-foot]") ?? root;
		return createPortal(
			<Tool
				label={t("reopen")}
				className={styles["readerLauncher"]}
				onClick={() => setDismissed(poll.id, false)}
			>
				<PollIcon />
			</Tool>,
			dock,
		);
	}
	const folded = !creating && !!poll && foldedId === poll.id;
	const header = creating ? (
		<>
			<strong>{t("create")}</strong>
			<Tool label={t("cancel")} onClick={() => setDraft(false)}>
				<CloseIcon />
			</Tool>
		</>
	) : folded ? (
		<button
			type="button"
			aria-label={t("reopen")}
			title={t("reopen")}
			onClick={() => setFoldedId(undefined)}
		>
			{t("title")} ·{" "}
			{t(
				"votes",
				poll.counts.reduce((sum, n) => sum + n, 0),
			)}
		</button>
	) : (
		<>
			<strong>{poll?.question}</strong>
			<Tool label={t("minimize")} onClick={() => setFoldedId(poll?.id)}>
				<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
					<path d="M2 8h12" stroke="currentColor" strokeWidth="2" />
				</svg>
			</Tool>
		</>
	);
	return createPortal(
		<FloatingPoll
			root={root}
			header={
				<>
					{header}
					{!creating && poll && (
						<Tool
							label={t("dismiss")}
							onClick={() => {
								setFoldedId(undefined);
								setDismissed(poll.id, true);
							}}
						>
							<CloseIcon />
						</Tool>
					)}
				</>
			}
		>
			{creating ? (
				<PollForm held={held} onClose={() => setDraft(false)} />
			) : !folded && poll ? (
				<Results key={poll.id} held={held} />
			) : null}
		</FloatingPoll>,
		document.body,
	);
}

function PollForm({ held, onClose }: { held: PollHeld; onClose: () => void }) {
	const { t } = useMessages(pollMessages);
	const action = useAction(held);
	const [size, setSize] = useState(2);
	const [duplicate, setDuplicate] = useState(false);
	const send = held.can.send;
	const active = held.data.poll && !held.data.poll.closed;
	return (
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
					new Set(options.map((value) => value.toLowerCase())).size !==
					options.length
				) {
					setDuplicate(true);
					return;
				}
				void action.run(async (ctx) => {
					if (!(await send.create({ question, options, minutes }, ctx)))
						throw new Error(t("failed"));
					onClose();
				});
			}}
		>
			<label>
				{t("question")}
				<Input name="question" maxLength={240} required pattern=".*\S.*" />
			</label>
			<div className={styles["row"]}>
				<span>{t("choices")}</span>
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
				<label className={styles["duration"]}>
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
			</div>
			{active && <ErrorLine text={t("active")} />}
			{action.error && <ErrorLine text={action.error} />}
			<Button type="submit" disabled={!!active || action.pending}>
				{t("start")}
			</Button>
		</form>
	);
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
			className={styles["results"]}
		>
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
			<div className={styles["row"]}>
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
			{action.error && <ErrorLine text={action.error} />}
		</section>
	);
}
