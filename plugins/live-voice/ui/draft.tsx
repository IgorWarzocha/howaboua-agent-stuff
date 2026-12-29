import { Composer } from "@earendil-works/elanor-react";
import {
	PI_WORKSPACE,
	type WorkspaceId,
	type ThingId,
} from "@earendil-works/pi-roam/v1";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import {
	CheckIcon,
	CloseIcon,
	ErrorLine,
	PageConnection,
	useAction,
	useMe,
	inEffectOf,
	useHeld,
	useMessages,
	useRegistry,
	useWorkspace,
	useThings,
	type Access,
} from "@earendil-works/pi-roam/v1/web";
import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import {
	DraftChannel,
	DraftProvider,
	VoiceSettingsKind,
	type VoiceEvent,
} from "../contract.ts";
import { startVoice, type VoiceHandle } from "../media.ts";
import type { DraftDictationProps } from "../shared/roam-voice/dictation.ts";
import { useCalling } from "./call.tsx";
import { messages } from "./commands.ts";
import { AudioIcon, VoiceButton } from "./icons.tsx";
import { DraftSetup } from "./draft-setup.tsx";
import styles from "./controls.module.css";

export function NewDraft({
	workspace,
	insert,
}: Pick<DraftDictationProps, "workspace" | "insert">) {
	const { empty, disabled, readOnly } = Composer.useStatus();
	const [generation, reset] = useState(0);
	const active = useRef(false);
	// Both Send and the keyboard shortcut clear the composer before handover.
	useLayoutEffect(() => {
		if (empty && active.current) reset((value) => value + 1);
	}, [empty]);
	if (disabled || readOnly) return null;
	return (
		<DraftControl
			key={generation}
			workspace={workspace}
			insert={insert}
			onActive={(value) => {
				active.current = value;
			}}
			newChat
		/>
	);
}

export function DraftControl(
	props: DraftDictationProps & { newChat?: boolean },
) {
	const connection = useRegistry(PageConnection);
	const calling = useCalling();
	const me = useMe();
	const [personal] = usePreference(DraftProvider);
	const home = useWorkspace(personal ? PI_WORKSPACE : props.workspace, [
		"info",
	]);
	const place = useWorkspace(props.workspace, ["info"]);
	if (me?.kind !== "person" || home.kind !== "ready") return null;
	return place.kind === "ready" && connection === "connected" && !calling ? (
		<Draft
			key={[place.held.data.info.workspace, me.person, personal].join(":")}
			providerHome={home.held.data.info.workspace}
			personal={personal}
			{...props}
			workspace={place.held.data.info.workspace}
		/>
	) : null;
}

function freshChannel() {
	return crypto.getRandomValues(new Uint32Array(4)).join("-");
}
function Draft(
	props: DraftDictationProps & {
		providerHome: WorkspaceId;
		personal: ThingId | null;
		newChat?: boolean;
	},
) {
	const [call, renew] = useState(freshChannel);
	const [error, setError] = useState<string>();
	const listed = useThings(props.workspace, {
		kind: VoiceSettingsKind,
	});
	const voice =
		listed.kind === "ready"
			? inEffectOf(listed.rows, VoiceSettingsKind.name)
			: undefined;
	const channel = useHeld(
		DraftChannel,
		voice && (!props.newChat || props.personal)
			? {
					workspace: props.workspace,
					thing: voice.thing,
					call,
					providerHome: props.providerHome,
					personal: props.personal ?? "",
					feed: !props.newChat,
				}
			: undefined,
		["available", "captureKey"],
	);
	if (!voice) return null;
	if (
		(props.newChat && !props.personal) ||
		channel.kind === "unavailable" ||
		(channel.kind === "ready" && !channel.held.data.available)
	)
		return <DraftSetup workspace={props.workspace} thing={voice.thing} />;
	if (channel.kind !== "ready") return null;
	const send = channel.held.can.send;
	if (!send) return null;
	return (
		<>
			{error && <ErrorLine text={error} />}
			<Recorder
				key={channel.held.data.captureKey}
				{...props}
				send={send}
				interrupted={() =>
					renew((previous) => (previous === call ? freshChannel() : previous))
				}
				end={(message) => {
					setError(message);
					renew(freshChannel());
				}}
			/>
		</>
	);
}

function Recorder({
	send,
	onActive,
	interrupted,
	insert,
	end,
}: DraftDictationProps & {
	send: Access<typeof DraftChannel, "send">;
	interrupted: () => void;
	end: (message?: string) => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(send);
	const active = useRef<VoiceHandle | undefined>(undefined);
	const [phase, setPhase] = useState<
		"connecting" | "recording" | "finishing"
	>();
	const [paused, setPaused] = useState(false);
	const [preview, setPreview] = useState("");
	const release = useEffectEvent(() => {
		onActive(false);
		interrupted();
	});
	useLayoutEffect(
		() => () => {
			const handle = active.current;
			active.current = undefined;
			if (handle) {
				handle.close();
				release();
			}
		},
		[],
	);
	function receive(event: VoiceEvent) {
		if (!active.current) return;
		switch (event.type) {
			case "ready":
				setPhase((previous) =>
					previous === "finishing" ? previous : "recording",
				);
				break;
			case "paused":
				setPaused(event.paused);
				break;
			case "preview":
				setPreview(event.text);
				break;
			case "notice":
				setPreview(event.message);
				break;
			case "error": {
				const partial = event.partial?.trim();
				if (partial) insert(partial);
				end(event.message);
				break;
			}
			case "ended":
				end();
				break;
			case "final": {
				const text = event.text.trim();
				if (text) insert(text);
				end(text ? undefined : t("empty"));
				break;
			}
		}
	}
	function start() {
		if (active.current) return;
		try {
			active.current = startVoice(
				send,
				action,
				undefined,
				"dictation",
				receive,
			);
			onActive(true);
			setPhase("connecting");
		} catch (reason) {
			end(reason instanceof Error ? reason.message : t("failed"));
		}
	}
	if (!phase)
		return (
			<VoiceButton label={t("dictate")} onClick={start}>
				<AudioIcon kind="mic" />
			</VoiceButton>
		);
	return (
		<>
			<output className={styles["detail"]}>{preview || t(phase)}</output>
			<output
				className={styles["indicator"]}
				data-state={phase === "recording" ? "dictation" : phase}
				aria-label={t(phase)}
			/>
			{paused && phase !== "finishing" && (
				<VoiceButton
					label={t("resume")}
					onClick={() => active.current?.resume()}
				>
					<AudioIcon kind="resume" />
				</VoiceButton>
			)}
			<VoiceButton label={t("abort")} onClick={() => end()}>
				<CloseIcon />
			</VoiceButton>
			{phase !== "finishing" && (
				<VoiceButton
					label={t("finish")}
					semantic="positive"
					onClick={() => {
						setPhase("finishing");
						active.current?.finish();
					}}
				>
					<CheckIcon />
				</VoiceButton>
			)}
		</>
	);
}
