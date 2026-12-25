import { ring, startCall, useRinging } from "./call.tsx";
import { AudioIcon, VoiceButton } from "./icons.tsx";
import {
	type Access,
	ErrorLine,
	CheckIcon,
	CloseIcon,
	useAction,
	useCommand,
	useCommandKeys,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import {
	useEffect,
	useEffectEvent,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import type {
	VoiceControlsSettings,
	VoiceChannel,
	VoiceEvent,
} from "../contract.ts";
import { startVoice } from "../media.ts";
import { mentionPart } from "@earendil-works/pi-roam/v1/mentions";
import {
	RecordingMention,
	type RecordingSubject,
} from "../recording-mention.ts";
import { commands, messages, useDictationCommand } from "./commands.ts";
import styles from "./controls.module.css";

type Props = Pick<ComposerButtonProps, "insert" | "focus"> & {
	session: SessionId;
	send: Access<typeof VoiceChannel, "send">;
	settings: VoiceControlsSettings;
	error: string | undefined;
	onEnd: (error?: string) => void;
};

type Phase = "idle" | "startingDictation" | "dictation" | "finishing";

export function VoiceControls({
	session,
	send,
	settings,
	error,
	insert,
	focus,
	onEnd,
}: Props) {
	const { t } = useMessages(messages);
	const action = useAction(send);

	const voiceKey = useCommandKeys(commands.voice);
	const dictateKey = useCommandKeys(commands.dictation);
	const active = useRef<ReturnType<typeof startVoice>>(undefined);
	const [phase, setPhase] = useState<Phase>("idle");
	const [paused, setPaused] = useState(false);
	const [notice, setNotice] = useState("");
	const [preview, setPreview] = useState("");
	const idle = phase === "idle";
	const previewBox = useRef<HTMLOutputElement>(null);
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

	function end(message?: string, text?: string, clip?: RecordingSubject) {
		const handle = active.current;
		active.current = undefined;
		handle?.close();
		if (text?.trim()) {
			insert(text.trim());
			focus();
		}
		if (clip) {
			const length =
				Math.floor(clip.seconds / 60) +
				":" +
				String(clip.seconds % 60).padStart(2, "0");
			insert([
				{
					...mentionPart(RecordingMention, clip, t("recordingChip", length)),
					id: clip.id,
				},
			]);
			focus();
		}
		onEnd(message);
	}

	function dictate() {
		if (active.current) return;
		setPhase("startingDictation");
		function receive(event: VoiceEvent) {
			if (!active.current) return;
			switch (event.type) {
				case "ready":
					setPhase("dictation");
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
					end(
						event.text.trim() || event.recording ? undefined : t("empty"),
						event.text,
						event.recording,
					);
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
			active.current = startVoice(send, action, settings, "dictation", receive);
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
	const stop = () => end();
	const call = () => startCall(send, action, settings, session);
	const answer = useEffectEvent(() => {
		ring(undefined);
		if (idle) call();
	});
	const rung = useRinging() === session;
	useEffect(() => {
		if (rung) answer();
	}, [rung]);
	const dictating = phase === "dictation" || phase === "startingDictation";
	useCommand(commands.voice, idle ? call : undefined);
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
		return (
			<>
				{error && (
					<span className={styles["detail"]}>
						<ErrorLine text={error} />
					</span>
				)}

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
	const detail = preview || notice;
	const status = {
		startingDictation: "connecting",
		dictation: "recording",
		finishing: "finishing",
	} as const;
	return (
		<>
			{detail && (
				<output ref={previewBox} className={styles["detail"]} dir="auto">
					{detail}
				</output>
			)}
			<output
				className={styles["indicator"]}
				data-state={phase}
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
	);
}
