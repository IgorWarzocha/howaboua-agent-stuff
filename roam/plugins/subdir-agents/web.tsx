// Settings and transcript notices for nested guidance.

import { Stack } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	DescriptionIcon,
	ErrorLine,
	RowList,
	SwitchRow,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMessages,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { entryRenderer } from "@earendil-works/pi-roam/v1/web/transcript";
import { NestedAgentsEntry, NestedAgentsMdSettingsKind } from "./contract.ts";
import styles from "./guidance.module.css";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	entryRenderer(self, NestedAgentsEntry, function GuidanceNotice({ entry }) {
		const { t } = useMessages(messages);
		const { paths } = entry.data;
		const label =
			paths.length === 1
				? t("loadedFile", paths[0]!.split(/[\\/]/).slice(-2).join("/"))
				: t("loadedFiles", paths.length);
		return (
			<span className={styles["notice"]} title={paths.join("\n")}>
				{label}
			</span>
		);
	});
	thingPage(self, NestedAgentsMdSettingsKind, {
		title: messages.message("kindTitle"),
		icon: DescriptionIcon,
		views: [],
		configuration: true,
		settings: { component: NestedAgentsSettings },
	});
	self.contribute(Translations, messages.translations);
});

function NestedAgentsSettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof NestedAgentsMdSettingsKind>) {
	const { t } = useMessages(messages);
	const readableConfigure = held.can.configure;
	const configure = readOnly ? undefined : readableConfigure;
	const enabled = useWatch(readableConfigure?.enabled);
	const action = useAction(held);

	if (enabled === undefined) return null;

	return (
		<Stack gap="small">
			<RowList>
				<SwitchRow
					checked={enabled}
					description={t("enabledLine")}
					label={t("enabled")}
					{...(configure && {
						onChange: (next: boolean) =>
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
