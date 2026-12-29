import { Stack } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	CheckIcon,
	ErrorLine,
	InputRow,
	PublicIcon,
	RowList,
	SwitchRow,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMessages,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { WebSettingsKind } from "./contract.ts";
import { messages } from "./messages.ts";

import { registerCards } from "./sources/cards.tsx";

export default defineFacet((_host, self) => {
	registerCards(self);
	thingPage(self, WebSettingsKind, {
		title: messages.message("kindTitle"),
		icon: PublicIcon,
		views: [],
		configuration: true,
		settings: { component: WebSettings },
	});
	self.contribute(Translations, messages.translations);
});
function WebSettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof WebSettingsKind>) {
	const { t } = useMessages(messages);
	const configure = held.can.configure;
	const enabled = useWatch(configure?.enabled);
	const model = useWatch(configure?.model);
	const [draft, setDraft] = useState<string>();
	const action = useAction(held);
	if (enabled === undefined || model === undefined) return null;
	const next = draft?.trim();
	const saveModel =
		configure && !readOnly && next && next !== model
			? () =>
					void action
						.run((ctx) => configure.setModel({ model: next }, ctx))
						.then(({ kind }) => {
							if (kind === "done") setDraft(undefined);
						})
			: undefined;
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
				{configure && !readOnly ? (
					<InputRow
						label={t("model")}
						description={t("modelNote")}
						value={draft ?? model}
						onChange={setDraft}
						onSubmit={() => saveModel?.()}
					/>
				) : (
					<ValueRow label={t("model")} value={model} />
				)}
				{saveModel && (
					<ActionRow label={t("save")} Icon={CheckIcon} onChoose={saveModel} />
				)}
			</RowList>
			{action.error !== undefined && <ErrorLine text={action.error} />}
		</Stack>
	);
}
