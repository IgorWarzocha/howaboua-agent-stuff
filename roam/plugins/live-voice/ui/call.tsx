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
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect, useSyncExternalStore } from "react";
import type {
	VoiceChannel,
	VoiceControlsSettings,
	VoiceEvent,
} from "../contract.ts";
import { startVoice, type VoiceHandle } from "../media.ts";
import { commands, messages } from "./commands.ts";
import { AudioIcon, VoiceButton } from "./icons.tsx";
import styles from "./controls.module.css";

// The page owns calls. The initiating action pins its original channel even
// when that conversation's composer disappears or another pane takes focus.
type Call = {
	handle: VoiceHandle;
	ready: boolean;
	muted: boolean;
	silenced: boolean;
	paused: boolean;
	notice: string;
	tasks: number;
};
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
function end(error?: string) {
	const prior = current();
	publish(error);
	prior?.handle.close();
}
function update(change: Partial<Call>) {
	if (typeof state === "object") publish({ ...state, ...change });
}
export function useCalling() {
	return useSyncExternalStore(subscribe, () => !!current());
}
export function startCall(
	send: Access<typeof VoiceChannel, "send">,
	action: Action,
	settings: VoiceControlsSettings,
) {
	if (current()) return;
	const handle = startVoice(send, action, settings, "call", receive);
	publish({
		handle,
		ready: false,
		muted: settings.provider === "gemini" && settings.manual,
		silenced: false,
		paused: false,
		notice: "",
		tasks: 0,
	});
	function receive(event: VoiceEvent) {
		if (current()?.handle !== handle) return;
		switch (event.type) {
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
	const live = typeof call === "object" ? call : undefined;
	useCommand(commands.voice, live ? stop : undefined);
	useCommand(commands.mute, live?.ready ? mute : undefined);
	useLayoutEffect(() => () => end(), []);
	useLayoutEffect(() => {
		if (connection !== "connected" && current()) end(t("lost"));
	}, [connection, t]);
	return null;
}
export function CallControls() {
	const call = useSyncExternalStore(subscribe, () => state);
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
	const detail = notice || (tasks ? t("working", tasks) : "");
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
