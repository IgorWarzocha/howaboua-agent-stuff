import { Drawer, Modal } from "@earendil-works/elanor-react";
import { type EpochMs, epochOf } from "@earendil-works/pi-roam/v1";
import {
	ArrowBackIcon,
	CalendarMonthIcon,
	CloseIcon,
	DeleteIcon,
	ErrorLine,
	HistoryIcon,
	useAction,
	useMessages,
	useNarrowViewport,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useMemo, useState } from "react";
import type { ScheduledPost } from "../contract.ts";
import { useFeed } from "./context.tsx";
import { webMessages } from "./messages.ts";
import { TipIconButton } from "./tooltip-button.tsx";
import styles from "./composer.module.css";

const MONTHS = [
	"January",
	"February",
	"March",
	"April",
	"May",
	"June",
	"July",
	"August",
	"September",
	"October",
	"November",
	"December",
] as const;

const HOURS_12 = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const;
const MINUTES = Array.from({ length: 60 }, (_, i) => i);

export function formatScheduleLabel(ms: number): string {
	const d = new Date(ms);
	const dayPart = new Intl.DateTimeFormat(undefined, {
		weekday: "short",
		day: "numeric",
		month: "short",
		year: "numeric",
	}).format(d);
	const timePart = new Intl.DateTimeFormat(undefined, {
		hour: "numeric",
		minute: "2-digit",
		hour12: true,
	})
		.format(d)
		.toLowerCase();
	return `${dayPart} at ${timePart}`;
}

function localTimezoneLabel(): string {
	const offsetMin = -new Date().getTimezoneOffset();
	const sign = offsetMin >= 0 ? "+" : "-";
	const abs = Math.abs(offsetMin);
	const hh = String(Math.floor(abs / 60)).padStart(2, "0");
	const mm = String(abs % 60).padStart(2, "0");
	const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
	return tz ? `GMT${sign}${hh}:${mm} (${tz})` : `GMT${sign}${hh}:${mm}`;
}

function splitDate(ms: number) {
	const d = new Date(ms);
	const h24 = d.getHours();
	return {
		year: d.getFullYear(),
		month: d.getMonth(),
		day: d.getDate(),
		hour12: h24 % 12 === 0 ? 12 : h24 % 12,
		minute: d.getMinutes(),
		ampm: h24 >= 12 ? ("PM" as const) : ("AM" as const),
	};
}

function daysInMonth(year: number, month: number): number {
	return new Date(year, month + 1, 0).getDate();
}

function ScheduleBody({
	initialMs,
	onConfirm,
	onClear,
	onClose,
}: {
	readonly initialMs: EpochMs | null;
	readonly onConfirm: (ms: EpochMs) => void;
	readonly onClear: () => void;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(webMessages);
	const { api, apiHeld } = useFeed();
	const { overlap: loadList, pending: listPending } = useAction(apiHeld);
	const cancelAction = useAction(apiHeld);

	const [openedAt] = useState(() => Date.now());
	const [tab, setTab] = useState<"pick" | "list">("pick");
	const [queued, setQueued] = useState<ScheduledPost[]>([]);
	const [pastError, setPastError] = useState(false);

	const start = useMemo(
		() => splitDate(initialMs ?? openedAt + 60 * 60_000),
		[initialMs, openedAt],
	);
	const [year, setYear] = useState(start.year);
	const [month, setMonth] = useState(start.month);
	const [day, setDay] = useState(start.day);
	const [hour12, setHour12] = useState(start.hour12);
	const [minute, setMinute] = useState(start.minute);
	const [ampm, setAmpm] = useState<"AM" | "PM">(start.ampm);

	const maxDay = daysInMonth(year, month);
	const clampedDay = Math.min(day, maxDay);
	const currentYear = new Date(openedAt).getFullYear();
	const years = [currentYear, currentYear + 1];

	const chosenMs = useMemo(() => {
		const h24 =
			ampm === "AM"
				? hour12 === 12
					? 0
					: hour12
				: hour12 === 12
					? 12
					: hour12 + 12;
		return new Date(year, month, clampedDay, h24, minute, 0, 0).getTime();
	}, [ampm, clampedDay, hour12, minute, month, year]);

	useEffect(() => {
		if (tab !== "list") return;
		let cancelled = false;
		void loadList((ctx) => api.scheduledPosts({}, ctx)).then((res) => {
			if (!cancelled && res.kind === "done") setQueued(res.value);
		});
		return () => {
			cancelled = true;
		};
	}, [api, loadList, tab]);

	const confirm = () => {
		if (chosenMs < Date.now() + 30_000) {
			setPastError(true);
			return;
		}
		setPastError(false);
		onConfirm(epochOf(chosenMs));
		onClose();
	};

	const cancelItem = async (id: string) => {
		const res = await cancelAction.overlap((ctx) =>
			api.cancelScheduled({ id }, ctx),
		);
		if (res.kind === "done") {
			setQueued((prev) => prev.filter((item) => item.id !== id));
		}
	};

	if (tab === "list") {
		return (
			<div className={styles["scheduleWrap"]}>
				<div className={styles["scheduleHeader"]}>
					<div className={styles["scheduleHeaderLeft"]}>
						<TipIconButton label={t("back")} onClick={() => setTab("pick")}>
							<ArrowBackIcon />
						</TipIconButton>
						<span className={styles["scheduleTitle"]}>
							{t("scheduledPosts")}
						</span>
					</div>
				</div>
				<div className={styles["scheduledListBody"]}>
					{listPending && queued.length === 0 ? (
						<div className={styles["workOnEmpty"]}>{t("loading")}</div>
					) : queued.length === 0 ? (
						<div className={styles["workOnEmpty"]}>{t("noScheduledPosts")}</div>
					) : (
						queued.map((item) => (
							<div className={styles["scheduledItem"]} key={item.id}>
								<div className={styles["scheduledItemMain"]}>
									<span className={styles["scheduledItemWhen"]}>
										<CalendarMonthIcon />
										<span>
											{t("willSendOn", formatScheduleLabel(item.scheduledFor))}
										</span>
									</span>
									<span className={styles["scheduledItemText"]}>
										{item.text || (item.hasPoll ? t("addPoll") : "…")}
									</span>
								</div>
								<TipIconButton
									disabled={cancelAction.pending}
									label={t("cancelScheduled")}
									onClick={() => void cancelItem(item.id)}
								>
									<DeleteIcon />
								</TipIconButton>
							</div>
						))
					)}
					{cancelAction.error ? <ErrorLine text={cancelAction.error} /> : null}
				</div>
			</div>
		);
	}

	return (
		<div className={styles["scheduleWrap"]}>
			<div className={styles["scheduleHeader"]}>
				<div className={styles["scheduleHeaderLeft"]}>
					<TipIconButton label={t("close")} onClick={onClose}>
						<CloseIcon />
					</TipIconButton>
					<span className={styles["scheduleTitle"]}>{t("schedule")}</span>
				</div>
				<div className={styles["scheduleHeaderRight"]}>
					{initialMs !== null ? (
						<button
							className={styles["scheduleClearBtn"]}
							onClick={() => {
								onClear();
								onClose();
							}}
							type="button"
						>
							{t("scheduleClear")}
						</button>
					) : null}
					<button
						className={styles["scheduleConfirmBtn"]}
						onClick={confirm}
						type="button"
					>
						{t("scheduleConfirm")}
					</button>
				</div>
			</div>

			<div className={styles["scheduleBody"]}>
				<div className={styles["scheduleSummary"]}>
					<CalendarMonthIcon />
					<span>{t("willSendOn", formatScheduleLabel(chosenMs))}</span>
				</div>

				<div className={styles["scheduleFieldGroup"]}>
					<span className={styles["scheduleGroupLabel"]}>
						{t("scheduleDate")}
					</span>
					<div className={styles["scheduleDateRow"]}>
						<label className={styles["pollSelectBox"]}>
							<span className={styles["pollSelectLabel"]}>
								{t("scheduleMonth")}
							</span>
							<select
								aria-label={t("scheduleMonth")}
								className={styles["pollSelect"]}
								onChange={(e) => {
									setMonth(Number(e.currentTarget.value));
									setPastError(false);
								}}
								value={month}
							>
								{MONTHS.map((label, idx) => (
									<option key={label} value={idx}>
										{label}
									</option>
								))}
							</select>
						</label>

						<label className={styles["pollSelectBox"]}>
							<span className={styles["pollSelectLabel"]}>
								{t("scheduleDay")}
							</span>
							<select
								aria-label={t("scheduleDay")}
								className={styles["pollSelect"]}
								onChange={(e) => {
									setDay(Number(e.currentTarget.value));
									setPastError(false);
								}}
								value={clampedDay}
							>
								{Array.from({ length: maxDay }, (_, i) => i + 1).map((d) => (
									<option key={d} value={d}>
										{d}
									</option>
								))}
							</select>
						</label>

						<label className={styles["pollSelectBox"]}>
							<span className={styles["pollSelectLabel"]}>
								{t("scheduleYear")}
							</span>
							<select
								aria-label={t("scheduleYear")}
								className={styles["pollSelect"]}
								onChange={(e) => {
									setYear(Number(e.currentTarget.value));
									setPastError(false);
								}}
								value={year}
							>
								{years.map((y) => (
									<option key={y} value={y}>
										{y}
									</option>
								))}
							</select>
						</label>

						<span className={styles["scheduleRowIcon"]} aria-hidden>
							<CalendarMonthIcon />
						</span>
					</div>
				</div>

				<div className={styles["scheduleFieldGroup"]}>
					<span className={styles["scheduleGroupLabel"]}>
						{t("scheduleTime")}
					</span>
					<div className={styles["scheduleTimeRow"]}>
						<label className={styles["pollSelectBox"]}>
							<span className={styles["pollSelectLabel"]}>
								{t("scheduleHour")}
							</span>
							<select
								aria-label={t("scheduleHour")}
								className={styles["pollSelect"]}
								onChange={(e) => {
									setHour12(Number(e.currentTarget.value));
									setPastError(false);
								}}
								value={hour12}
							>
								{HOURS_12.map((h) => (
									<option key={h} value={h}>
										{h}
									</option>
								))}
							</select>
						</label>

						<label className={styles["pollSelectBox"]}>
							<span className={styles["pollSelectLabel"]}>
								{t("scheduleMinute")}
							</span>
							<select
								aria-label={t("scheduleMinute")}
								className={styles["pollSelect"]}
								onChange={(e) => {
									setMinute(Number(e.currentTarget.value));
									setPastError(false);
								}}
								value={minute}
							>
								{MINUTES.map((m) => (
									<option key={m} value={m}>
										{String(m).padStart(2, "0")}
									</option>
								))}
							</select>
						</label>

						<label className={styles["pollSelectBox"]}>
							<span className={styles["pollSelectLabel"]}>
								{t("scheduleAmPm")}
							</span>
							<select
								aria-label={t("scheduleAmPm")}
								className={styles["pollSelect"]}
								onChange={(e) => {
									setAmpm(e.currentTarget.value as "AM" | "PM");
									setPastError(false);
								}}
								value={ampm}
							>
								<option value="AM">AM</option>
								<option value="PM">PM</option>
							</select>
						</label>

						<span className={styles["scheduleRowIcon"]} aria-hidden>
							<HistoryIcon />
						</span>
					</div>
				</div>

				<div className={styles["scheduleTzBlock"]}>
					<span className={styles["scheduleGroupLabel"]}>
						{t("scheduleTimezone")}
					</span>
					<span className={styles["scheduleTzValue"]}>
						{localTimezoneLabel()}
					</span>
				</div>

				{pastError ? <ErrorLine text={t("schedulePastError")} /> : null}
			</div>

			<div className={styles["scheduleFooter"]}>
				<button
					className={styles["scheduleFooterLink"]}
					onClick={() => setTab("list")}
					type="button"
				>
					{t("scheduledPosts")}
				</button>
			</div>
		</div>
	);
}

export function ScheduleSheet({
	open,
	scheduledFor,
	onConfirm,
	onClear,
	onClose,
}: {
	readonly open: boolean;
	readonly scheduledFor: EpochMs | null;
	readonly onConfirm: (ms: EpochMs) => void;
	readonly onClear: () => void;
	readonly onClose: () => void;
}) {
	const narrow = useNarrowViewport();

	const body = open ? (
		<ScheduleBody
			initialMs={scheduledFor}
			onClear={onClear}
			onClose={onClose}
			onConfirm={onConfirm}
		/>
	) : null;

	if (narrow) {
		return (
			<Drawer.Root
				onOpenChange={(next) => {
					if (!next) onClose();
				}}
				open={open}
			>
				<Drawer.Portal>
					<Drawer.Backdrop />
					<Drawer.Viewport>
						<Drawer.Popup className={styles["sheetPopup"]}>{body}</Drawer.Popup>
					</Drawer.Viewport>
				</Drawer.Portal>
			</Drawer.Root>
		);
	}

	return (
		<Modal.Root
			onOpenChange={(next) => {
				if (!next) onClose();
			}}
			open={open}
		>
			<Modal.Portal>
				<Modal.Backdrop />
				<Modal.Viewport>
					<Modal.Popup className={styles["schedulePopup"]}>
						<Modal.Body>{body}</Modal.Body>
					</Modal.Popup>
				</Modal.Viewport>
			</Modal.Portal>
		</Modal.Root>
	);
}
