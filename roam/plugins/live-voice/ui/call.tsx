import {
	type Access,
	type Action,
	CloseIcon,
	ErrorLine,
	PageConnection,
	StopCircleIcon,
	useCommand,
	useCommandKeys,
	useMessages,
	useLinks,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import type {
	VoiceChannel,
	VoiceControlsSettings,
	VoiceEvent,
	VoiceTransfer,
} from "../contract.ts";
import { startVoice, type VoiceHandle } from "../media.ts";
import { commands, messages } from "./commands.ts";
import { AudioIcon, VoiceButton } from "./icons.tsx";
import styles from "./controls.module.css";

// The page owns calls. The initiating action pins its original channel even
// when that conversation's composer disappears or another pane takes focus.
type Call = {
	handle: VoiceHandle;
	/** The chat being talked to. */
	session: SessionId;
	ready: boolean;
	muted: boolean;
	silenced: boolean;
	paused: boolean;
	notice: string;
	tasks: number;
	/** Whether this side of a transfer speaks with the other voice. */
	alternate: boolean;
};
/** Where the caller asked to go. Their call here goes on until that side is ready. */
type Move = VoiceTransfer & {
	source: VoiceHandle;
	timer: number;
	joining?: VoiceHandle;
};
let move: Move | undefined;
const MOVE_TIMEOUT_MS = 60_000;
let state: Call | string | undefined;
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}
function publish(next: typeof state) {
	state = next;
	for (const notify of listeners) notify();
}
function current() {
	return typeof state === "object" ? state : undefined;
}
function setMove(next: Move | undefined) {
	window.clearTimeout(move?.timer);
	move = next;
	for (const notify of listeners) notify();
}
export function useMove() {
	return useSyncExternalStore(subscribe, () => move);
}
/** The session to show again after a transfer failed. */
let goBack: SessionId | undefined;
/** The caller stays where they are, and Pi hears why. */
function stay(reason: string) {
	const failed = move;
	if (!failed) return;
	goBack = failed.from.session;
	setMove(undefined);
	failed.joining?.close();
	update({ notice: reason });
	void failed.source.moved(failed.id, reason).catch(() => {});
}
function end(error?: string) {
	const prior = current();
	if (move) {
		const { joining } = move;
		setMove(undefined);
		joining?.close();
	}
	publish(error);
	prior?.handle.close();
}
function update(change: Partial<Call>) {
	if (typeof state === "object") publish({ ...state, ...change });
}
/** Composers of the session a caller is moving to. */
let waiting = 0;
export function awaitCaller() {
	waiting++;
	return () => {
		waiting--;
	};
}
export function useCalling() {
	return useSyncExternalStore(subscribe, () => !!current());
}
export function startCall(
	send: Access<typeof VoiceChannel, "send">,
	action: Action,
	settings: VoiceControlsSettings,
	session: SessionId,
) {
	if (current()) return;
	const handle = startVoice(send, action, settings, "call", (event) =>
		receive(handle, event),
	);
	publish({
		handle,
		session,
		ready: false,
		muted: settings.provider === "gemini" && settings.manual,
		silenced: false,
		paused: false,
		notice: "",
		tasks: 0,
		alternate: false,
	});
}
/** Joins the caller to the conversation they were passed to. */
export function joinCall(
	send: Access<typeof VoiceChannel, "send">,
	action: Action,
	settings: VoiceControlsSettings,
) {
	const to = move;
	const call = current();
	if (!to || to.joining || !call) return;
	const alternate = !call.alternate;
	const { from, note, id, source } = to;
	let muted = call.muted;
	const handle = startVoice(
		send,
		action,
		settings,
		"call",
		(event) => {
			if (current()?.handle === handle) {
				// Someone who muted themselves stays muted.
				if (event.type === "ready" && muted) handle.mute(true);
				receive(handle, event);
				return;
			}
			if (move?.joining !== handle) return;
			if (event.type === "error") stay(event.message);
			else if (event.type === "ended") stay("The call there ended.");
			else if (event.type === "prepared") {
				const now = current();
				if (!now) return;
				muted = now.muted;
				setMove(undefined);
				handle.silence(now.silenced);
				publish({
					handle,
					session: to.session,
					ready: false,
					muted,
					silenced: now.silenced,
					paused: false,
					notice: "",
					tasks: 0,
					alternate,
				});
				// Only one side holds the microphone at a time.
				void source
					.moved(id)
					.catch(() => {})
					.then(() => handle.activate(event.id));
			}
		},
		{ from, note, alternate },
	);
	setMove({ ...to, joining: handle });
}
function receive(handle: VoiceHandle, event: VoiceEvent) {
	if (current()?.handle !== handle) return;
	switch (event.type) {
		case "transfer":
			if (move) {
				void handle.moved(event.id, "Already moving.").catch(() => {});
				break;
			}
			setMove({
				...event,
				source: handle,
				timer: window.setTimeout(
					() => stay("That conversation did not answer in time."),
					MOVE_TIMEOUT_MS,
				),
			});
			break;
		case "tasks":
			update({ tasks: event.pending });
			break;
		case "ready":
			update({ ready: true, notice: "" });
			break;
		case "notice":
			update({ notice: event.message });
			break;
		case "paused":
			update({ paused: event.paused });
			break;
		case "error":
			end(event.message);
			break;
		case "ended":
			end();
			break;
	}
}
function mute() {
	const call = current();
	if (!call?.ready) return;
	const muted = !call.muted;
	call.handle.mute(muted);
	update({ muted });
}
function silence() {
	const call = current();
	if (!call) return;
	const silenced = !call.silenced;
	call.handle.silence(silenced);
	update({ silenced });
}
function stop() {
	end();
}
export function CallLifetime() {
	const call = useSyncExternalStore(subscribe, () => state);
	const connection = useRegistry(PageConnection);
	const { t } = useMessages(messages);
	const links = useLinks();
	const to = useMove();
	const session = to?.session;
	const opening = to?.id;
	useEffect(() => {
		if (!session || !opening) return;
		// The composer of the conversation takes the call from here.
		const timer = window.setTimeout(() => {
			if (!move?.joining && !waiting)
				links.open({ kind: "workspace", workspace: session });
		});
		return () => window.clearTimeout(timer);
	}, [session, opening, links]);
	useEffect(() => {
		if (to || !goBack) return;
		links.open({ kind: "workspace", workspace: goBack });
		goBack = undefined;
	}, [to, links]);
	const live = typeof call === "object" ? call : undefined;
	useCommand(commands.voice, live ? stop : undefined);
	useCommand(commands.mute, live?.ready ? mute : undefined);
	useLayoutEffect(() => () => end(), []);
	useLayoutEffect(() => {
		if (connection !== "connected" && current()) end(t("lost"));
	}, [connection, t]);
	return null;
}
/** The call as it stands, or why the last one failed. */
export function useCall() {
	return useSyncExternalStore(subscribe, () => state);
}
export const callActions = { mute, silence, stop };
export function CallControls() {
	const call = useCall();
	const moving = !!useMove();
	const { t } = useMessages(messages);
	const voiceKey = useCommandKeys(commands.voice);
	const muteKey = useCommandKeys(commands.mute);
	if (!call) return null;
	if (typeof call === "string")
		return (
			<div className={styles["bar"]}>
				<span className={styles["callDetail"]} title={call}>
					<ErrorLine text={call} />
				</span>
				<VoiceButton density="compact" label={t("dismiss")} onClick={stop}>
					<CloseIcon />
				</VoiceButton>
			</div>
		);
	const { muted, silenced, paused, notice, tasks, ready, handle } = call;
	const detail = moving
		? t("moving")
		: notice || (tasks ? t("working", tasks) : "");
	const status = t(!ready ? "connecting" : muted ? "muted" : "live");
	return (
		<div className={styles["bar"]}>
			<output
				className={styles["indicator"]}
				data-state={!ready ? "connecting" : muted ? "muted" : "call"}
				aria-label={detail || status}
				title={detail || status}
				data-working={tasks > 0}
			/>
			{paused && (
				<VoiceButton
					density="compact"
					label={t("resume")}
					semantic="information"
					onClick={() => handle.resume()}
				>
					<AudioIcon kind="resume" />
				</VoiceButton>
			)}
			{ready && (
				<>
					<VoiceButton
						density="compact"
						label={t(muted ? "unmuteMic" : "muteMic")}
						shortcut={muteKey}
						aria-pressed={muted}
						onClick={mute}
					>
						<AudioIcon kind="mic" off={muted} />
					</VoiceButton>
					<VoiceButton
						density="compact"
						label={t(silenced ? "sound" : "silence")}
						aria-pressed={silenced}
						onClick={silence}
					>
						<AudioIcon kind="speaker" off={silenced} />
					</VoiceButton>
				</>
			)}
			<VoiceButton
				density="compact"
				label={t("stop")}
				semantic="negative"
				shortcut={voiceKey}
				onClick={stop}
			>
				<StopCircleIcon />
			</VoiceButton>
		</div>
	);
}
