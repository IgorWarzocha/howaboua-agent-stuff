import { Stack } from "@earendil-works/elanor-react";
import {
	defineFacet,
	idOf,
	type InputOf,
	type ThingId,
	Translations,
} from "@earendil-works/pi-roam/v1";
import { rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import {
	ErrorLine,
	HowToVoteIcon,
	inEffectOf,
	type MakeProps,
	requestForm,
	RowList,
	SwitchRow,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMakeState,
	useMessages,
	useOverriddenStart,
	useThing,
	useThings,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import {
	composerPart,
	entryRenderer,
	type TextSourceProps,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useState } from "react";
import { AskSettingsKind, CommandInstructions } from "./contract.ts";
import styles from "./commands.module.css";
import { AskForm } from "./inbox/form.tsx";
import { messages } from "./messages.ts";
import { askPlugin } from "./plugin.ts";
import { AskRequest } from "./inbox/request.ts";

export default defineFacet((_host, self) => {
	composerPart(self, {
		slot: "suggestions",
		part: askPlugin.id("commands"),
		trigger: { character: "/", position: "start" },
		completes: {
			kind: "text",
			title: messages.message("kindTitle"),
			source: AskCommands,
		},
	});
	entryRenderer(
		self,
		CommandInstructions,
		function InstructionNotice({ entry }) {
			const { t } = useMessages(messages);
			return (
				<span className={styles["notice"]}>
					{t(
						"instructions",
						entry.data.commands.map((name) => "/" + name).join(", "),
					)}
				</span>
			);
		},
	);
	requestForm(self, AskRequest, AskForm, { icon: HowToVoteIcon });
	thingPage(self, AskSettingsKind, {
		title: messages.message("kindTitle"),
		icon: HowToVoteIcon,
		views: [],
		configuration: true,
		make: { component: AskMake },
		settings: { component: AskSettings },
	});
	self.contribute(Translations, messages.translations);
});

const switches = ["enabled", "grill", "fold"] as const;

type AskValues = {
	readonly enabled: boolean;
	readonly grill: boolean;
	readonly fold: boolean;
};

const ASK_DEFAULTS: AskValues = { enabled: true, grill: true, fold: true };

type AskMakeProps = MakeProps<InputOf<typeof AskSettingsKind>>;

function AskMake({ overrides, ...props }: AskMakeProps) {
	return overrides === undefined ? (
		<AskMakeForm {...props} start={ASK_DEFAULTS} />
	) : (
		<AskMakeFromThing {...props} thing={overrides} />
	);
}

function AskMakeFromThing({
	thing,
	...props
}: AskMakeProps & { readonly thing: ThingId }) {
	const { start } = useOverriddenStart(
		AskSettingsKind,
		props.workspace,
		thing,
		switches,
		({ enabled, grill, fold }) => ({ enabled, grill, fold }),
		ASK_DEFAULTS,
	);
	return start === undefined ? null : <AskMakeForm {...props} start={start} />;
}

function AskMakeForm({
	blocked,
	onState,
	prefill,
	start,
}: AskMakeProps & { readonly start: AskValues }) {
	const { t } = useMessages(messages);
	const [enabled, setEnabled] = useState(
		() => prefill?.enabled ?? start.enabled,
	);
	const [grill, setGrill] = useState(() => prefill?.grill ?? start.grill);
	const [fold, setFold] = useState(() => prefill?.fold ?? start.fold);
	useMakeState(
		onState,
		() => ({ kind: "ready", input: { enabled, grill, fold } }),
		[enabled, grill, fold],
	);
	return (
		<Stack gap="small">
			<RowList>
				<SwitchRow
					checked={enabled}
					description={t("enabledLine")}
					disabled={blocked}
					label={t("enabled")}
					onChange={setEnabled}
				/>
				<SwitchRow
					checked={grill}
					description={t("grillLine")}
					disabled={blocked}
					label={t("grill")}
					onChange={setGrill}
				/>
				<SwitchRow
					checked={fold}
					description={t("foldLine")}
					disabled={blocked}
					label={t("fold")}
					onChange={setFold}
				/>
			</RowList>
		</Stack>
	);
}

function AskCommands({ query, scope, report }: TextSourceProps) {
	const { t } = useMessages(messages);
	const listed = useThings(scope.workspace, { kind: AskSettingsKind });
	const row =
		listed.kind === "ready"
			? inEffectOf(listed.rows, AskSettingsKind.name)
			: undefined;
	const settings = useThing(
		AskSettingsKind,
		scope.workspace,
		row && idOf(AskSettingsKind, row),
		switches,
	);
	const data = settings.kind === "ready" ? settings.held.data : undefined;
	const done =
		listed.kind !== "loading" && (!row || settings.kind !== "loading");
	const grill = data?.enabled && data.grill;
	const fold = data?.enabled && data.fold;
	const grillHint = t("grillLine");
	const foldHint = t("foldLine");
	useEffect(() => {
		const items = [
			{ label: "grill", enabled: grill, hint: grillHint },
			{ label: "fold", enabled: fold, hint: foldHint },
		].flatMap(({ label, enabled, hint }) => {
			const score = rankLabel(query, label);
			return enabled && score > 0
				? [{ key: label, label, hint, score, insert: "/" + label + " " }]
				: [];
		});
		report({ query, items, done });
	}, [query, report, done, grill, fold, grillHint, foldHint]);
	return null;
}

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
					{...(configure && {
						onChange: (next: boolean) =>
							void action.run((ctx) =>
								configure.setEnabled({ enabled: next }, ctx),
							),
					})}
				/>
				<SwitchRow
					checked={grill}
					description={t("grillLine")}
					label={t("grill")}
					{...(configure && {
						onChange: (next: boolean) =>
							void action.run((ctx) =>
								configure.setConfig({ grill: next }, ctx),
							),
					})}
				/>
				<SwitchRow
					checked={fold}
					description={t("foldLine")}
					label={t("fold")}
					{...(configure && {
						onChange: (next: boolean) =>
							void action.run((ctx) =>
								configure.setConfig({ fold: next }, ctx),
							),
					})}
				/>
			</RowList>
			{action.error !== undefined && <ErrorLine text={action.error} />}
		</Stack>
	);
}
