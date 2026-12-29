import { Stack, TextArea } from "@earendil-works/elanor-react";
import {
	defineFacet,
	type InputOf,
	type ThingId,
	Translations,
} from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	AutoAwesomeIcon,
	CheckIcon,
	ErrorLine,
	type MakeProps,
	RowHeading,
	RowList,
	SwitchRow,
	thingPage,
	type ThingSettingsProps,
	useAction,
	useMakeState,
	useMessages,
	useOverriddenStart,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import { SuggestionsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { suggestionsPlugin } from "./plugin.ts";
import { DEFAULT_INSTRUCTIONS } from "./shared/instructions.ts";
import { SuggestionModelRow } from "./suggestion-model.tsx";
import { Suggestion } from "./suggestion.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, SuggestionsKind, {
		title: messages.message("kindTitle"),
		icon: AutoAwesomeIcon,
		views: [],
		configuration: true,
		make: { component: SuggestionsMake },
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

const makeFields = ["enabled", "instructions"] as const;

type SuggestionMakeValues = {
	readonly enabled: boolean;
	readonly instructions: string;
};

const SUGGESTIONS_DEFAULTS: SuggestionMakeValues = {
	enabled: true,
	instructions: DEFAULT_INSTRUCTIONS,
};

type SuggestionsMakeProps = MakeProps<InputOf<typeof SuggestionsKind>>;

function SuggestionsMake({ overrides, ...props }: SuggestionsMakeProps) {
	return overrides === undefined ? (
		<SuggestionsMakeForm {...props} start={SUGGESTIONS_DEFAULTS} />
	) : (
		<SuggestionsMakeFromThing {...props} thing={overrides} />
	);
}

function SuggestionsMakeFromThing({
	thing,
	...props
}: SuggestionsMakeProps & { readonly thing: ThingId }) {
	const { start } = useOverriddenStart(
		SuggestionsKind,
		props.workspace,
		thing,
		makeFields,
		({ enabled, instructions }) => ({ enabled, instructions }),
		SUGGESTIONS_DEFAULTS,
	);
	return start === undefined ? null : (
		<SuggestionsMakeForm {...props} start={start} />
	);
}

function SuggestionsMakeForm({
	blocked,
	onState,
	prefill,
	start,
}: SuggestionsMakeProps & { readonly start: SuggestionMakeValues }) {
	const { t } = useMessages(messages);
	const [enabled, setEnabled] = useState(
		() => prefill?.enabled ?? start.enabled,
	);
	const [instructions, setInstructions] = useState(
		() => prefill?.instructions ?? start.instructions,
	);
	useMakeState(
		onState,
		() => ({ kind: "ready", input: { enabled, instructions } }),
		[enabled, instructions],
	);
	return (
		<Stack align="stretch" gap="xxSmall">
			<RowList>
				<SwitchRow
					checked={enabled}
					description={t("enabledNote")}
					disabled={blocked}
					label={t("enabled")}
					onChange={setEnabled}
				/>
			</RowList>
			<RowHeading>{t("instructions")}</RowHeading>
			<TextArea
				aria-label={t("instructions")}
				maxLength={8000}
				onChange={(event) => setInstructions(event.currentTarget.value)}
				readOnly={blocked}
				rows={6}
				value={instructions}
			/>
		</Stack>
	);
}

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
