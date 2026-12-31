import { ring, startCall, useRinging } from "./call.tsx";
import { AudioIcon, VoiceButton } from "./icons.tsx";
import {
	type Access,
	ErrorLine,
	CheckIcon,
	CloseIcon,
	useAction,
	useHeld,
	useCommand,
	useCommandKeys,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { DictationMode, SendOnFinish } from "../contract.ts";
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
	conversation: ConversationKey;
	send: Access<typeof VoiceChannel, "send">;
	settings: VoiceControlsSettings;
	error: string | undefined;
	onEnd: (error?: string) => void;
};

type Phase = "idle" | "startingDictation" | "dictation" | "finishing";

export function VoiceControls({
	session,
	conversation,
	send,
	settings,
	error,
	insert,
	focus,
	onEnd,
}: Props) {
	const { t } = useMessages(messages);
	const action = useAction(send);
	const [dictationMode] = usePreference(DictationMode);
	const [sendOnFinish] = usePreference(SendOnFinish);
	const chat = useHeld(
		AgentConversation,
		sendOnFinish ? { session, conversation } : undefined,
		[],
	);
	const sender = chat.kind === "ready" ? chat.held.can.send : undefined;
	const submission = useAction(sender);
	const [recovery, setRecovery] = useState<{
		message: string;
		insert: () => void;
	}>();
	const [sendAtStart, setSendAtStart] = useState(false);
	const autoSend = sendAtStart && sendOnFinish;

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

	function end(message?: string) {
		const handle = active.current;
		active.current = undefined;
		handle?.close();
		onEnd(message);
	}

	const deliver = useEffectEvent(
		async (text: string, clip?: RecordingSubject, error?: string) => {
			const part = clip
				? mentionPart(
						RecordingMention,
						clip,
						t(
							"recordingChip",
							Math.floor(clip.seconds / 60) +
								":" +
								String(clip.seconds % 60).padStart(2, "0"),
						),
					)
				: text.trim();
			if (!part) return end(error ?? t("empty"));
			function addToDraft() {
				insert(
					typeof part === "string" ? part : [{ ...part, id: part.subject.id }],
				);
				focus();
				end(error);
			}
			if (!sendAtStart) return addToDraft();
			// Never replace selected draft text on failure. Let the person choose where to insert it.
			if (!autoSend || !sender || error !== undefined)
				return setRecovery({
					message: error ?? t("sendFailed"),
					insert: addToDraft,
				});
			const result = await submission.run((ctx) =>
				sender.submit(
					{
						parts: [part],
						whenBusy: "steer",
						requestId: crypto.randomUUID(),
					},
					ctx,
				),
			);
			if (!active.current) return;
			if (result.kind === "done") return end();
			setRecovery({
				message: result.kind === "failed" ? result.error : t("sendFailed"),
				insert: addToDraft,
			});
		},
	);

	function dictate() {
		if (active.current) return;
		setSendAtStart(sendOnFinish);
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
					void deliver(event.text, event.recording);
					break;
				case "error":
					void deliver(event.partial ?? "", undefined, event.message);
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
		!submission.pending && (dictating || phase === "finishing")
			? stop
			: undefined,
	);
	useDictationCommand(
		dictationMode === "push",
		idle ? dictate : dictating ? finish : undefined,
		finish,
	);

	if (recovery)
		return (
			<>
				<ErrorLine text={recovery.message} />
				<VoiceButton label={t("insertDictation")} onClick={recovery.insert}>
					<CheckIcon />
				</VoiceButton>
				<VoiceButton label={t("dismiss")} onClick={stop}>
					<CloseIcon />
				</VoiceButton>
			</>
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
		dictation: autoSend ? "recordingToSend" : "recording",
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
			<VoiceButton
				disabled={submission.pending}
				label={t("abort")}
				onClick={stop}
			>
				<CloseIcon />
			</VoiceButton>
			{dictating && (
				<VoiceButton
					label={t(autoSend ? "finishAndSend" : "finish")}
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
