import {
	defineFacet,
	Translations,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	command,
	ErrorLine,
	PageConnection,
	useHeld,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import {
	composerPart,
	type ComposerButtonProps,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import { VoiceChannel } from "./contract.ts";
import { voicePlugin } from "./plugin.ts";
import { registerPreferences, useVoiceSettings } from "./preferences.tsx";
import type { VoiceSettings } from "./settings.ts";
import { messages as preferences } from "./settings/messages.ts";
import { commands, messages } from "./ui/commands.ts";
import { VoiceControls } from "./ui/controls.tsx";

export default defineFacet((_host, self) => {
	registerPreferences(self);
	self.contribute(Translations, [
		...messages.translations,
		...preferences.translations,
	]);
	for (const item of Object.values(commands)) command(self, item);
	// On phones the other slots can move into More, which unmounts on pick.
	composerPart(self, {
		slot: "below",
		part: voicePlugin.id("controls"),
		component: VoiceComposer,
	});
});

function VoiceComposer({ where, insert, focus }: ComposerButtonProps) {
	const { session, conversation } = where;
	const connection = useRegistry(PageConnection);
	const settings = useVoiceSettings();
	if (!settings || !session || !conversation || connection !== "connected")
		return null;
	return (
		<VoiceChannelControls
			key={session + "/" + conversation}
			session={session}
			settings={settings}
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
	settings,
}: Pick<ComposerButtonProps, "insert" | "focus"> & {
	session: SessionId;
	conversation: ConversationKey;
	settings: VoiceSettings;
}) {
	const [call, setCall] = useState(channelId);
	const [error, setError] = useState<string>();
	const channel = useHeld(VoiceChannel, { session, conversation, call }, []);
	if (channel.kind === "failed") return <ErrorLine text={channel.error} />;
	const send = channel.kind === "ready" ? channel.held.can.send : undefined;
	if (!send) return null;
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
