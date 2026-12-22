import {
	defineFacet,
	Translations,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	pageHold,
	useMessages,
	Components,
	componentOf,
	command,
	thingPage,
	ForumIcon,
	ErrorLine,
	PageConnection,
	useHeld,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import {
	composerPart,
	entryRenderer,
	type ComposerButtonProps,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import styles from "./ui/controls.module.css";
import { VoiceCallEntry, VoiceChannel, VoiceSettingsKind } from "./contract.ts";
import { voicePlugin } from "./plugin.ts";
import { VoiceSettingsPage } from "./settings/page.tsx";
import { messages as settingsMessages } from "./settings/messages.ts";
import { commands, messages } from "./ui/commands.ts";
import { RailFootView } from "@earendil-works/pi-roam/v1/web/coding";
import { VoiceRailFoot } from "./ui/rail-foot.tsx";
import { CallLifetime, useCalling } from "./ui/call.tsx";
import { VoiceControls } from "./ui/controls.tsx";

export default defineFacet((_host, self) => {
	pageHold(self, CallLifetime);
	entryRenderer(self, VoiceCallEntry, function CallNotice({ entry }) {
		const { t } = useMessages(messages);
		return (
			<div className={styles["detail"]}>
				{entry.data.state === "active"
					? t("callStarted", entry.data.name)
					: t("callEnded", entry.data.name)}
			</div>
		);
	});
	self.contribute(Components, [
		componentOf(RailFootView, VoiceRailFoot, { replaces: true }),
	]);
	thingPage(self, VoiceSettingsKind, {
		title: settingsMessages.message("title"),
		icon: ForumIcon,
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

	const calling = useCalling();
	if (calling || !session || !conversation || connection !== "connected")
		return null;
	return (
		<VoiceChannelControls
			key={session + "/" + conversation}
			session={session}
			conversation={conversation}
			insert={insert}
			focus={focus}
		/>
	);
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
