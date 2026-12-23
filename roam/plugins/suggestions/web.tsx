import { Stack, TextArea } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	CheckIcon,
	AutoAwesomeIcon,
	ErrorLine,
	RowHeading,
	RowList,
	SwitchRow,
	thingPage,
	type ThingSettingsProps,
	useAction,
	useMessages,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import { SuggestionsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { suggestionsPlugin } from "./plugin.ts";
import { SuggestionModelRow } from "./suggestion-model.tsx";
import { Suggestion } from "./suggestion.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, SuggestionsKind, {
		title: messages.message("kindTitle"),
		icon: AutoAwesomeIcon,
		views: [],
		configuration: true,
		settings: { component: SuggestionSettings },
	});
	composerPart(self, {
		slot: "below",
		part: suggestionsPlugin.id("draft"),
		component: function Draft({ focus, insert, where }) {
			return where.session && where.conversation ? (
				<Suggestion
					conversation={where.conversation}
					focus={focus}
					insert={insert}
					session={where.session}
				/>
			) : null;
		},
	});
	self.contribute(Translations, messages.translations);
});

function SuggestionSettings({
	held,
	readOnly,
	workspace,
}: ThingSettingsProps<typeof SuggestionsKind>) {
	const { t } = useMessages(messages);
	const { configure } = held.can;
	const enabled = useWatch(configure?.enabled);
	const model = useWatch(configure?.model);
	const instructions = useWatch(configure?.instructions);
	const action = useAction(configure);
	const [draft, setDraft] = useState<string>();
	if (
		!configure ||
		enabled === undefined ||
		model === undefined ||
		instructions === undefined
	)
		return null;
	const changed = draft !== undefined && draft !== instructions;
	return (
		<Stack align="stretch" gap="xxSmall">
			<RowList>
				<SwitchRow
					checked={enabled}
					description={t("enabledNote")}
					disabled={readOnly || action.pending}
					label={t("enabled")}
					onChange={(next) =>
						void action.run((ctx) =>
							configure.setEnabled({ enabled: next }, ctx),
						)
					}
				/>
			</RowList>
			<SuggestionModelRow
				model={model}
				workspace={workspace}
				{...(readOnly
					? {}
					: {
							save: (next, ctx) => configure.setModel({ model: next }, ctx),
						})}
			/>
			<RowHeading>{t("instructions")}</RowHeading>
			<TextArea
				aria-label={t("instructions")}
				onChange={(event) => setDraft(event.currentTarget.value)}
				readOnly={readOnly}
				rows={6}
				value={draft ?? instructions}
			/>
			{changed && !readOnly ? (
				<RowList>
					<ActionRow
						disabled={action.pending}
						Icon={CheckIcon}
						label={t("save")}
						onChoose={() =>
							void action.run(async (ctx) => {
								await configure.setInstructions({ instructions: draft }, ctx);
								setDraft(undefined);
							})
						}
					/>
				</RowList>
			) : null}
			{action.error === undefined ? null : <ErrorLine text={action.error} />}
		</Stack>
	);
}
