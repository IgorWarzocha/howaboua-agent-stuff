import { Stack } from "@earendil-works/elanor-react";
import { defineFacet, idOf, Translations } from "@earendil-works/pi-roam/v1";
import { rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import {
	ErrorLine,
	HowToVoteIcon,
	inEffectOf,
	requestForm,
	RowList,
	SwitchRow,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMessages,
	useThing,
	useThings,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import {
	composerPart,
	entryRenderer,
	type TextSourceProps,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect } from "react";
import { AskSettingsKind, CommandInstructions } from "./contract.ts";
import styles from "./commands.module.css";
import { AskForm } from "./form.tsx";
import { messages } from "./messages.ts";
import { askPlugin } from "./plugin.ts";
import { AskRequest } from "./request.ts";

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
		settings: { component: AskSettings },
	});
	self.contribute(Translations, messages.translations);
});

const switches = ["enabled", "grill", "fold"] as const;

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
