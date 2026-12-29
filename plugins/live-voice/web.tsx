import { preferenceView } from "@earendil-works/pi-roam/v1/web/preferences";
import { DraftPreference } from "./settings/draft-access.tsx";
import {
	DictationModePreference,
	SendOnFinishPreference,
} from "./settings/preferences.tsx";
import {
	defineFacet,
	Translations,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	pageHold,
	useMessages,
	command,
	thingPage,
	ErrorLine,
	PageConnection,
	useAction,
	useHeld,
	useMe,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import {
	composerPart,
	entryRenderer,
	useOpenConversation,
	type ComposerButtonProps,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { usePaneConversations } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useLayoutEffect, useState } from "react";
import styles from "./ui/controls.module.css";
import {
	DictationMode,
	DraftProvider,
	SendOnFinish,
	VoiceCallEntry,
	VoiceChannel,
	VoiceRequestEntry,
	VoiceSettingsKind,
	VoiceTurnEntry,
} from "./contract.ts";
import { voicePlugin } from "./plugin.ts";
import { VoiceSettingsPage } from "./settings/page.tsx";
import { messages as settingsMessages } from "./settings/messages.ts";
import { commands, messages } from "./ui/commands.ts";
import {
	awaitCaller,
	CallLifetime,
	joinCall,
	ring,
	useCalling,
	useMove,
} from "./ui/call.tsx";
import { mentionType } from "@earendil-works/pi-roam/v1/web/mentions";
import { RecordingMention } from "./recording-mention.ts";
import { CallWindow } from "./ui/call-window.tsx";
import { VoiceIcon } from "./ui/icons.tsx";
import { VoiceControls } from "./ui/controls.tsx";
import { VoiceRing } from "./shared/roam-voice/ring.ts";
import { DraftDictation } from "./shared/roam-voice/dictation.ts";
import { DraftControl, NewDraft } from "./ui/draft.tsx";

export default defineFacet((host, self) => {
	const group = settingsMessages.message("title");
	preferenceView(self, {
		group,
		preference: DictationMode,
		title: settingsMessages.message("dictationMode"),
		component: DictationModePreference,
	});
	preferenceView(self, {
		group,
		preference: SendOnFinish,
		title: settingsMessages.message("sendOnFinish"),
		description: settingsMessages.message("sendOnFinishNote"),
		component: SendOnFinishPreference,
	});
	preferenceView(self, {
		group,
		preference: DraftProvider,
		title: settingsMessages.message("draftPreference"),
		description: settingsMessages.message("draftBilling"),
		component: DraftPreference,
	});
	host.serve(VoiceRing, { compose: (table) => table[0]?.value });
	self.contribute(VoiceRing, ring);
	host.serve(DraftDictation, { compose: (table) => table[0]?.value });
	self.contribute(DraftDictation, {
		render: (props) => <DraftControl {...props} />,
	});
	pageHold(self, CallLifetime);
	pageHold(self, CallWindow);
	entryRenderer(self, VoiceCallEntry, function CallNotice({ entry }) {
		const { t } = useMessages(messages);
		return (
			<div className={styles["detail"]}>
				{entry.data.state === "ended"
					? t("callEnded", entry.data.name)
					: entry.data.from
						? t("passedHere", entry.data.name, entry.data.from)
						: t("callStarted", entry.data.name)}
			</div>
		);
	});
	mentionType(self, RecordingMention, {
		title: messages.message("recordingTitle"),
		icon: VoiceIcon,
	});
	entryRenderer(self, VoiceTurnEntry, function SpokenTurn({ entry }) {
		const { t } = useMessages(messages);
		const { role, name, text } = entry.data;
		return (
			<div className={styles["detail"]}>
				{role === "user" ? t("callerSaid", name, text) : t("voiceSaid", text)}
			</div>
		);
	});
	entryRenderer(self, VoiceRequestEntry, function SpokenRequest({ entry }) {
		const { t } = useMessages(messages);
		return (
			<div>
				<div className={styles["detail"]}>{t("askedByVoice")}</div>
				{entry.data.text}
			</div>
		);
	});
	thingPage(self, VoiceSettingsKind, {
		title: settingsMessages.message("title"),
		icon: VoiceIcon,
		views: [],
		configuration: true,
		settings: { component: VoiceSettingsPage },
	});
	self.contribute(Translations, [
		...messages.translations,
		...settingsMessages.translations,
	]);
	for (const item of Object.values(commands)) command(self, item);
	composerPart(self, {
		slot: "controls",
		part: voicePlugin.id("controls"),
		component: VoiceComposer,
	});
});

function VoiceComposer({ where, insert, focus }: ComposerButtonProps) {
	const { session, conversation } = where;
	const connection = useRegistry(PageConnection);
	const me = useMe();

	const calling = useCalling();
	const move = useMove();
	if (!session && !conversation)
		return <NewDraft workspace={where.workspace} insert={insert} />;
	if (
		!session ||
		!conversation ||
		connection !== "connected" ||
		me?.kind !== "person"
	)
		return null;
	if (move?.session === session)
		return (
			<Arrival
				key={move.id}
				session={session}
				conversation={conversation}
				to={move.conversation}
			/>
		);
	if (calling) return null;
	return (
		<VoiceChannelControls
			key={me.person + "/" + session + "/" + conversation}
			session={session}
			conversation={conversation}
			insert={insert}
			focus={focus}
		/>
	);
}

// A caller was passed to this session. The composer of the right conversation joins
// them, so the page's own access decides whether they may.
function Arrival({
	session,
	conversation,
	to,
}: {
	session: SessionId;
	conversation: ConversationKey;
	to: ConversationKey | null;
}) {
	const panes = usePaneConversations(session);
	const open = useOpenConversation();
	useLayoutEffect(() => awaitCaller(), []);
	const target =
		to ??
		(panes.kind === "ready"
			? panes.conversations.find(({ kind }) => kind === "main")?.conversation
			: undefined);
	useEffect(() => {
		if (target && target !== conversation) open?.(target);
	}, [target, conversation, open]);
	return target === conversation ? (
		<JoinCall session={session} conversation={conversation} />
	) : null;
}

function JoinCall({
	session,
	conversation,
}: {
	session: SessionId;
	conversation: ConversationKey;
}) {
	const [call] = useState(channelId);
	const channel = useHeld(VoiceChannel, { session, conversation, call }, [
		"controls",
	]);
	const held = channel.kind === "ready" ? channel.held : undefined;
	const send = held?.can.send;
	const action = useAction(send);
	const settings = held?.data.controls;
	useEffect(() => {
		if (send && settings) joinCall(send, action, settings);
	}, [send, action, settings]);
	return null;
}

// Pre-hold a fresh channel so the gesture can unlock browser audio synchronously.
function VoiceChannelControls({
	session,
	conversation,
	insert,
	focus,
}: Pick<ComposerButtonProps, "insert" | "focus"> & {
	session: SessionId;
	conversation: ConversationKey;
}) {
	const [call, setCall] = useState(channelId);
	const [error, setError] = useState<string>();
	const channel = useHeld(VoiceChannel, { session, conversation, call }, [
		"controls",
	]);
	if (channel.kind === "failed") return <ErrorLine text={channel.error} />;
	const send = channel.kind === "ready" ? channel.held.can.send : undefined;
	const settings = channel.kind === "ready" ? channel.held.data.controls : null;
	if (!send || !settings) return null;
	return (
		<VoiceControls
			key={call}
			session={session}
			conversation={conversation}
			send={send}
			settings={settings}
			insert={insert}
			focus={focus}
			error={error}
			onEnd={(message) => {
				setError(message);
				setCall(channelId());
			}}
		/>
	);
}
function channelId() {
	return crypto.getRandomValues(new Uint32Array(4)).join("-");
}
