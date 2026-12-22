import { AudioIcon, VoiceButton } from "./icons.tsx";
import {
	type Access,
	ErrorLine,
	SettingsIcon,
	CheckIcon,
	CloseIcon,
	StopCircleIcon,
	useAction,
	useCommand,
	useCommandKeys,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { MeModalRoute, meRoute } from "@earendil-works/pi-roam/v1/web/chrome";
import { useModalRouteHref } from "@earendil-works/pi-roam/v1/web/kit";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useLayoutEffect, useRef, useState } from "react";
import type { VoiceChannel, VoiceEvent, VoiceMode } from "../contract.ts";
import { startVoice } from "../media.ts";
import { VOICE_PROVIDER_LABELS, type VoiceSettings } from "../settings.ts";
import { commands, messages, useDictationCommand } from "./commands.ts";
import styles from "./controls.module.css";

type Props = Pick<ComposerButtonProps, "insert" | "focus"> & {
	send: Access<typeof VoiceChannel, "send">;
	settings: VoiceSettings;
	error: string | undefined;
	onEnd: (error?: string) => void;
};

type Phase =
	| "idle"
	| "connecting"
	| "startingDictation"
	| "call"
	| "dictation"
	| "finishing";

export function VoiceControls({
	send,
	settings,
	error,
	insert,
	focus,
	onEnd,
}: Props) {
	const { t } = useMessages(messages);
	const action = useAction(send);
	const href = useModalRouteHref();
	const voiceKey = useCommandKeys(commands.voice);
	const dictateKey = useCommandKeys(commands.dictation);
	const muteKey = useCommandKeys(commands.mute);
	const active = useRef<ReturnType<typeof startVoice>>(undefined);
	const [phase, setPhase] = useState<Phase>("idle");
	const [muted, setMuted] = useState(false);
	const [silenced, setSilenced] = useState(false);
	const [paused, setPaused] = useState(false);
	const [notice, setNotice] = useState("");
	const [preview, setPreview] = useState("");
	const idle = phase === "idle";
	const previewBox = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const box = previewBox.current;
		if (box) box.scrollTop = box.scrollHeight;
	}, [preview]);

	useLayoutEffect(
		() => () => {
			const handle = active.current;
			active.current = undefined;
			handle?.close();
		},
		[],
	);

	function end(message?: string, text?: string) {
		const handle = active.current;
		active.current = undefined;
		handle?.close();
		if (text?.trim()) {
			insert(text.trim());
			focus();
		}
		onEnd(message);
	}

	function start(mode: VoiceMode) {
		if (active.current) return;
		const manual =
			mode === "call" &&
			settings.provider === "gemini" &&
			settings.gemini.activityDetection === "manual";
		setMuted(manual);
		setPhase(mode === "call" ? "connecting" : "startingDictation");
		function receive(event: VoiceEvent) {
			if (!active.current) return;
			switch (event.type) {
				case "ready":
					setPhase(mode);
					break;
				case "preview":
					setPreview(event.text);
					break;
				case "notice":
					setNotice(event.message);
					break;
				case "paused":
					setPaused(event.paused);
					break;
				case "final":
					end(event.text.trim() ? undefined : t("empty"), event.text);
					break;
				case "error":
					end(event.message, event.partial);
					break;
				case "ended":
					end();
					break;
			}
		}
		try {
			active.current = startVoice(send, action, settings, mode, receive);
		} catch (reason) {
			end(reason instanceof Error ? reason.message : t("failed"));
		}
	}

	function finish() {
		// The browser can already be buffering speech before the provider is ready.
		if (phase !== "dictation" && phase !== "startingDictation") return;
		setPhase("finishing");
		active.current?.finish();
	}
	function mute() {
		active.current?.mute(!muted);
		setMuted(!muted);
	}
	function silence() {
		active.current?.silence(!silenced);
		setSilenced(!silenced);
	}
	const stop = () => end();
	const call = () => start("call");
	const dictate = () => start("dictation");
	const dictating = phase === "dictation" || phase === "startingDictation";
	useCommand(
		commands.voice,
		idle ? call : phase === "call" || phase === "connecting" ? stop : undefined,
	);
	useCommand(commands.mute, phase === "call" ? mute : undefined);
	useCommand(
		commands.cancel,
		dictating || phase === "finishing" ? stop : undefined,
	);
	useDictationCommand(
		settings.dictationMode === "push",
		idle ? dictate : dictating ? finish : undefined,
		finish,
	);

	if (idle) {
		const settingsLabel = t(
			"settings",
			VOICE_PROVIDER_LABELS[settings.provider],
		);
		return (
			<>
				{error && (
					<span className={styles["detail"]}>
						<ErrorLine text={error} />
					</span>
				)}
				<VoiceButton
					label={settingsLabel}
					nativeButton={false}
					render={
						<a
							aria-label={settingsLabel}
							href={href(
								MeModalRoute,
								meRoute.format({ kind: "section", name: "live-voice" }),
							)}
						/>
					}
				>
					<SettingsIcon />
				</VoiceButton>
				<VoiceButton
					label={t("dictate")}
					shortcut={dictateKey}
					onClick={dictate}
				>
					<AudioIcon kind="mic" />
				</VoiceButton>
				<VoiceButton label={t("call")} shortcut={voiceKey} onClick={call}>
					<AudioIcon kind="waveform" />
				</VoiceButton>
			</>
		);
	}
	const status = {
		connecting: "connecting",
		startingDictation: "connecting",
		call: muted ? "muted" : "live",
		dictation: "recording",
		finishing: "finishing",
	} as const;
	return (
		<>
			{(notice || preview) && (
				<div ref={previewBox} className={styles["detail"]} dir="auto">
					{preview || notice}
				</div>
			)}
			<output
				className={styles["indicator"]}
				data-state={muted ? "muted" : phase}
				aria-label={t(status[phase])}
				title={t(status[phase])}
			/>
			{paused && phase !== "finishing" && (
				<VoiceButton
					label={t("resume")}
					semantic="information"
					onClick={() => active.current?.resume()}
				>
					<AudioIcon kind="resume" />
				</VoiceButton>
			)}
			{phase === "call" ? (
				<>
					<VoiceButton
						label={t(muted ? "unmuteMic" : "muteMic")}
						shortcut={muteKey}
						aria-pressed={muted}
						onClick={mute}
					>
						<AudioIcon kind="mic" off={muted} />
					</VoiceButton>
					<VoiceButton
						label={t(silenced ? "sound" : "silence")}
						aria-pressed={silenced}
						onClick={silence}
					>
						<AudioIcon kind="speaker" off={silenced} />
					</VoiceButton>
					<VoiceButton
						label={t("stop")}
						semantic="negative"
						shortcut={voiceKey}
						onClick={stop}
					>
						<StopCircleIcon />
					</VoiceButton>
				</>
			) : (
				<>
					<VoiceButton label={t("abort")} onClick={stop}>
						<CloseIcon />
					</VoiceButton>
					{dictating && (
						<VoiceButton
							label={t("finish")}
							shortcut={dictateKey}
							semantic="positive"
							onClick={finish}
						>
							<CheckIcon />
						</VoiceButton>
					)}
				</>
			)}
		</>
	);
}
