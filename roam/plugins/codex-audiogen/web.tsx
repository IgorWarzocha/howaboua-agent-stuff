import { Stack } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	RowList,
	SwitchRow,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMessages,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { registerCards } from "./cards.tsx";
import { AudiogenSettingsKind } from "./contract.ts";
import { messages } from "./messages.ts";

function WaveformIcon() {
	return (
		<svg
			width="20"
			height="20"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
		>
			<path d="M3 10v4m4.5-8v12M12 3v18m4.5-14v10M21 10v4" />
		</svg>
	);
}

export default defineFacet((_host, self) => {
	registerCards(self);
	thingPage(self, AudiogenSettingsKind, {
		title: messages.message("kindTitle"),
		icon: WaveformIcon,
		views: [],
		configuration: true,
		settings: { component: AudiogenSettings },
	});
	self.contribute(Translations, messages.translations);
});

function AudiogenSettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof AudiogenSettingsKind>) {
	const { t } = useMessages(messages);
	const configure = held.can.configure;
	const enabled = useWatch(configure?.enabled);
	const action = useAction(held);
	if (enabled === undefined) return null;
	return (
		<Stack gap="small">
			<RowList>
				<SwitchRow
					checked={enabled}
					label={t("enabled")}
					{...(configure &&
						!readOnly && {
							onChange: (next) =>
								void action.run((ctx) =>
									configure.setEnabled({ enabled: next }, ctx),
								),
						})}
				/>
			</RowList>
			{action.error !== undefined && <ErrorLine text={action.error} />}
		</Stack>
	);
}
