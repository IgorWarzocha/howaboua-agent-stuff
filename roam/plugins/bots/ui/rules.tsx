import { Stack, TextArea } from "@earendil-works/elanor-react";
import {
	compareNames,
	type InputOf,
	type ThingListRow,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	CheckIcon,
	CloseIcon,
	EditIcon,
	NotAvailable,
	PolicyIcon,
	useHeldEach,
	useLinks,
	useLocate,
	useNames,
	useThings,
	ErrorLine,
	type MakeProps,
	RowHeading,
	RowNote,
	type ThingSettingsProps,
	useAction,
	useMakeState,
	useMessages,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { BotRulesKind } from "../contract.ts";
import styles from "./bots.module.css";
import { messages } from "../messages.ts";
import { NO_RULES } from "../tool-copy.ts";

const RULE_FIELDS = ["rules"] as const;
type RuleProps = {
	rules: string;
	save?: ((rules: string) => void) | undefined;
	busy: boolean;
};

export function ResidentRules({
	workspace,
	...props
}: RuleProps & { workspace: WorkspaceId }) {
	const { t } = useMessages(messages);
	const list = useThings(workspace, { kind: BotRulesKind });
	const rows =
		list.kind === "ready"
			? list.rows
					.filter((row) => row.available && !row.hidden && row.letIn)
					.sort((a, b) => a.level - b.level || compareNames(a, b))
			: [];
	const holds = useHeldEach(
		BotRulesKind.contract,
		rows.map((row) => ({ workspace, thing: row.thing })),
		RULE_FIELDS,
	);
	const layers = rows.flatMap((row, index) => {
		const hold = holds[index];
		if (hold?.kind !== "ready" || hold.held.data.rules === undefined)
			return [
				hold?.kind === "failed" ? (
					<ErrorLine key={row.thing} text={hold.error} />
				) : hold?.kind === "loading" ? null : (
					<NotAvailable key={row.thing} />
				),
			];
		const text = hold.held.data.rules.trim();
		return text
			? [
					<InheritedRule
						key={row.thing}
						owner={row.from ?? workspace}
						row={row}
						text={text}
					/>,
				]
			: [];
	});
	const inherited = list.kind !== "ready" || layers.length > 0;
	return (
		<>
			{inherited ? (
				<Stack align="stretch" gap="xxSmall">
					<RowHeading>{t("inheritedHardRules")}</RowHeading>
					{list.kind === "ready" ? (
						layers
					) : list.kind === "loading" ? null : list.kind === "failed" ? (
						<ErrorLine text={list.error} />
					) : (
						<NotAvailable />
					)}
				</Stack>
			) : null}
			<RulesSettings {...props} inherited={inherited} />
		</>
	);
}

function InheritedRule({
	owner,
	row,
	text,
}: {
	owner: WorkspaceId;
	row: ThingListRow;
	text: string;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const names = useNames();
	const located = useLocate({ kind: "workspace", workspace: owner });
	const place = located.kind === "ready" ? located.path.at(-1) : undefined;
	return (
		<details className={styles["instructions"]}>
			<summary>
				{row.name}
				{place ? " · " + names.place(place.kind, place.name) : ""}
			</summary>
			<div>{text}</div>
			<ActionRow
				Icon={PolicyIcon}
				label={t("openSource")}
				href={links.href(
					{ kind: "thing", workspace: owner, thing: row.thing },
					{ kind: "settings" },
				)}
			/>
		</details>
	);
}

function RulesSettings({
	rules,
	save,
	busy,
	place = false,
	inherited = false,
}: RuleProps & { place?: boolean; inherited?: boolean }) {
	const { t } = useMessages(messages);
	const [draft, setDraft] = useState<string>();
	if (draft === rules && rules.trim()) setDraft(undefined);
	const text = draft ?? rules;
	const label = t(place ? "rules" : inherited ? "additionalRules" : "botRules");
	if (!place && !inherited && !rules.trim() && draft === undefined)
		return (
			<Stack align="stretch" gap="xxSmall">
				<RowHeading>{t("defaultRules")}</RowHeading>
				<RowNote>{NO_RULES}</RowNote>
				{save ? (
					<ActionRow
						Icon={EditIcon}
						label={t("editRules")}
						onChoose={() => setDraft(NO_RULES)}
					/>
				) : null}
			</Stack>
		);
	return (
		<Stack align="stretch" gap="xxSmall">
			<RowHeading>{label}</RowHeading>
			<TextArea
				aria-label={label}
				maxLength={8000}
				onChange={({ currentTarget }) => setDraft(currentTarget.value)}
				readOnly={!save}
				rows={inherited && !text ? 2 : 5}
				value={text}
			/>
			{place ? <RowNote>{t("placeHardRulesNote")}</RowNote> : null}
			{save && draft !== undefined && text !== rules ? (
				<ActionRow
					disabled={busy}
					Icon={CheckIcon}
					label={t("save")}
					onChoose={() => {
						save(text);
						if (!text.trim()) setDraft(undefined);
					}}
				/>
			) : null}
			{save && draft !== undefined ? (
				<ActionRow
					disabled={busy}
					Icon={CloseIcon}
					label={t("cancel")}
					onChoose={() => setDraft(undefined)}
				/>
			) : null}
		</Stack>
	);
}

/** Make form for place-inheritable `BotRulesKind`. */
export function MakeBotRules({
	onState,
	blocked,
}: MakeProps<InputOf<typeof BotRulesKind>>) {
	const { t } = useMessages(messages);
	const [rules, setRules] = useState("");
	useMakeState(onState, () => ({ kind: "ready", input: { rules } }), [rules]);
	return (
		<Stack align="stretch" gap="xxSmall">
			<TextArea
				aria-label={t("rules")}
				disabled={blocked}
				maxLength={8000}
				onChange={({ currentTarget }) => setRules(currentTarget.value)}
				rows={6}
				value={rules}
			/>
			<RowNote>{t("placeHardRulesNote")}</RowNote>
		</Stack>
	);
}

/** Settings screen for place-inheritable `BotRulesKind`. */
export function BotRulesSettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof BotRulesKind>) {
	const rules = useWatch(held.can.read?.rules);
	const configure = readOnly ? undefined : held.can.configure;
	const action = useAction(held);
	if (rules === undefined) return null;
	return (
		<Stack align="stretch" gap="xxSmall">
			<RulesSettings
				busy={action.pending}
				place
				rules={rules}
				save={
					configure
						? (next) =>
								void action.run((ctx) =>
									configure.setRules({ rules: next }, ctx),
								)
						: undefined
				}
			/>
			{action.error ? <ErrorLine text={action.error} /> : null}
		</Stack>
	);
}
