import { Stack } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	HowToVoteIcon,
	requestForm,
	RowList,
	SwitchRow,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMessages,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { AskSettingsKind } from "./contract.ts";
import { AskForm } from "./form.tsx";
import { messages } from "./messages.ts";
import { AskRequest } from "./request.ts";

export default defineFacet((_host, self) => {
	requestForm(self, AskRequest, AskForm, { icon: HowToVoteIcon });
	thingPage(self, AskSettingsKind, {
		title: messages.message("kindTitle"),
		icon: HowToVoteIcon,
		views: [],
		configuration: true,
		settings: { component: AskSettings },
	});
	self.contribute(Translations, messages.translations);
});

function AskSettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof AskSettingsKind>) {
	const { t } = useMessages(messages);
	const readable = held.can.configure;
	const configure = readOnly ? undefined : readable;
	const enabled = useWatch(readable?.enabled);
	const grill = useWatch(readable?.grill);
	const fold = useWatch(readable?.fold);
	const action = useAction(held);

	if (enabled === undefined || grill === undefined || fold === undefined) {
		return null;
	}

	return (
		<Stack gap="small">
			<RowList>
				<SwitchRow
					checked={enabled}
					description={t("enabledLine")}
					label={t("enabled")}
					onChange={
						configure === undefined
							? undefined
							: (next) =>
									void action.run((ctx) =>
										configure.setEnabled({ enabled: next }, ctx),
									)
					}
				/>
				<SwitchRow
					checked={grill}
					description={t("grillLine")}
					label={t("grill")}
					onChange={
						configure === undefined
							? undefined
							: (next) =>
									void action.run((ctx) =>
										configure.setConfig({ grill: next }, ctx),
									)
					}
				/>
				<SwitchRow
					checked={fold}
					description={t("foldLine")}
					label={t("fold")}
					onChange={
						configure === undefined
							? undefined
							: (next) =>
									void action.run((ctx) =>
										configure.setConfig({ fold: next }, ctx),
									)
					}
				/>
			</RowList>
			<ErrorLine text={action.error} />
		</Stack>
	);
}
