import { Stack } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	LayersIcon,
	RowList,
	SwitchRow,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMessages,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { SitesSettingsKind } from "./contract.ts";
import { messages } from "./messages.ts";

import { registerCards } from "./publication/cards.tsx";

export default defineFacet((_host, self) => {
	registerCards(self);
	thingPage(self, SitesSettingsKind, {
		title: messages.message("kindTitle"),
		icon: LayersIcon,
		views: [],
		configuration: true,
		settings: { component: SitesSettings },
	});
	self.contribute(Translations, messages.translations);
});
function SitesSettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof SitesSettingsKind>) {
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
